/**
 * The benchmark runner.
 *
 * For every {task × modality × model × seed} cell it: builds a fresh app, wraps
 * the model in the token meter (bench/token-provider.ts — the SAME meter for
 * both modalities), runs the modality under a wall-clock + iteration cap, then
 * runs the task's oracle against the FINAL app state (never the transcript). It
 * writes one JSONL row per run to bench/results/<label>.jsonl and dumps a
 * transcript file for every failure.
 *
 * `runMatrix` is the reusable core (tests inject a mock providerFactory);
 * `main()` is the CLI that wires the real Anthropic provider from dress-shop/.env.
 */
import { mkdirSync, readFileSync, writeFileSync, appendFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { LLMProvider } from 'agentfootprint/providers';
import { anthropic } from 'agentfootprint/providers';
import { loadDotEnv } from '../src/chatbot/env.js';
import { taskById } from './tasks.js';
import { createCountingProvider } from './token-provider.js';
import { hcifootprintModality } from './modalities/hcifootprint.js';
import { domDumpModality } from './modalities/dom-dump.js';
import { axTreeModality } from './modalities/ax-tree.js';
import { flatCatalogModality, flatFilteredModality } from './modalities/flat-catalog.js';
import type { Modality } from './modalities/types.js';
import type { MarkerMode } from './ablation/strip.js';
import { INJECTIONS, type InjectionId } from './ablation/inject.js';
import { ABLATION_CONFIG, PILOT_CONFIG, RESULTS_DIR, type BenchConfig } from './config.js';
import { MANIFEST_PATH } from './manifest.js';

/**
 * The committed scenario lock's hash, read ONCE per matrix.
 *
 * Once per matrix and not once per row: a grid must be stamped with the manifest
 * it STARTED under, and re-reading would let a mid-run regeneration split one
 * grid across two hashes without saying so. Missing or unreadable is recorded as
 * absent — a provenance field that guesses is worse than one that is empty.
 */
function committedManifestHash(): string | undefined {
  try {
    const parsed = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8')) as { contentHash?: unknown };
    return typeof parsed.contentHash === 'string' ? parsed.contentHash : undefined;
  } catch {
    return undefined;
  }
}

/** All registered modalities — shared with bench/scale.ts. */
export const MODALITIES: Record<string, Modality> = {
  [hcifootprintModality.id]: hcifootprintModality,
  [domDumpModality.id]: domDumpModality,
  [axTreeModality.id]: axTreeModality,
  [flatCatalogModality.id]: flatCatalogModality,
  [flatFilteredModality.id]: flatFilteredModality,
};

/** One JSONL row — everything captured for a single run. */
export interface RunRecord {
  readonly ts: string;
  readonly taskId: string;
  readonly modality: string;
  readonly model: string;
  readonly seed: number;
  readonly success: boolean;
  readonly oracleDetail: string;
  readonly errored: boolean;
  readonly timedOut: boolean;
  readonly confirmations: number;
  readonly llmCalls: number;
  readonly toolCalls: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly totalTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
  readonly wallMs: number;
  readonly reply: string;
  /**
   * THE SCENARIO THIS NUMBER CAME FROM, stamped on the row itself.
   *
   * The manifest pins the scenario; what it could not do was say WHICH manifest
   * a given row ran under. That had to be reconstructed from file timestamps —
   * and it was, once, for the D2 grid, which is forensics rather than
   * provenance (bench/BENCH-FINDINGS.md §4). A row now carries the committed
   * `contentHash` it started against, so a results file and a manifest can be
   * checked against each other by reading them.
   *
   * Absent on rows written before this existed, and on a run with no committed
   * manifest to read — never guessed.
   */
  readonly manifestHash?: string;
  /** Present only on failed/errored runs. */
  readonly transcriptPath?: string;
  // ── D2 columns. Present for modalities with an app port to instrument. ──
  /** 'on' = the shipped interface; 'off' = honesty markers stripped from every result. */
  readonly markers?: MarkerMode;
  /** The injected condition and whether it was really established. */
  readonly inject?: InjectionId;
  readonly injectApplied?: boolean;
  readonly injectNote?: string;
  readonly calls?: number;
  readonly refusals?: number;
  readonly hallucinatedFires?: number;
  readonly hallucinatedFiresToldAbout?: number;
  readonly hallucinatedFiresNotToldAbout?: number;
  readonly replans?: number;
  readonly regroundings?: number;
  readonly repeats?: number;
  readonly markersServed?: number;
  readonly markersRemoved?: number;
  /** D2 grid cell id (`<markers>|<inject>`) — stamped by the ablation driver. */
  readonly cell?: string;
}

/** Returns the BASE provider for a cell (runMatrix wraps it in the token meter). */
export type ProviderFactory = (ctx: {
  taskId: string;
  modalityId: string;
  model: string;
  seed: number;
}) => LLMProvider;

export interface RunMatrixDeps {
  readonly providerFactory: ProviderFactory;
  /** Sink for each finished row. Default: append JSONL to the results file. */
  readonly writeRow?: (row: RunRecord) => void;
  /** Where failure transcripts are written. Default: RESULTS_DIR/transcripts. */
  readonly transcriptDir?: string;
  /**
   * Which runs leave a transcript file. Default 'failures' (the debugging need).
   * 'all' is what a PAID study needs: the raw transcript of every cell is the
   * primary record — a scoring table nobody can re-read the runs behind is not
   * evidence. `transcriptPath` is then set on every row, passing or failing.
   */
  readonly transcripts?: 'failures' | 'all';
  /** Extra columns stamped on every row (the D2 driver stamps its cell id). */
  readonly stamp?: Readonly<Record<string, unknown>>;
  readonly log?: (line: string) => void;
}

/** Race a promise against a wall-clock cap. Resolves `{ timedOut: true }` on cap. */
async function withTimeout<T>(p: Promise<T>, ms: number): Promise<{ timedOut: false; value: T } | { timedOut: true }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<{ timedOut: true }>((resolve) => {
    timer = setTimeout(() => resolve({ timedOut: true }), ms);
  });
  try {
    const value = await Promise.race([p.then((v) => ({ timedOut: false as const, value: v })), timeout]);
    return value;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Slug-safe fragment for a transcript filename. */
function slug(s: string): string {
  return s.replace(/[^a-zA-Z0-9._-]/g, '_');
}

export async function runMatrix(config: BenchConfig, deps: RunMatrixDeps): Promise<RunRecord[]> {
  const log = deps.log ?? (() => {});
  const transcriptDir = deps.transcriptDir ?? join(RESULTS_DIR, 'transcripts');
  const writeRow = deps.writeRow ?? (() => {});
  const records: RunRecord[] = [];
  const manifestHash = committedManifestHash();

  for (const model of config.models) {
    for (const seed of config.seeds) {
      for (const taskId of config.taskIds) {
        const task = taskById(taskId);
        for (const modalityId of config.modalities) {
          const modality = MODALITIES[modalityId];
          if (!modality) throw new Error(`Unknown modality '${modalityId}'.`);
          // A task declares the modalities it is DEFINED for (bench/tasks.ts).
          // Skipping is honest; scoring a baseline on a session-held oracle is not.
          if (!task.modalities.includes(modalityId)) {
            log(`▷ skip ${taskId} · ${modalityId} — the task is not defined for this modality`);
            continue;
          }

          const base = deps.providerFactory({ taskId, modalityId, model, seed });
          const counting = createCountingProvider(base);
          log(`▶ ${taskId} · ${modalityId} · ${model} · seed ${seed}`);

          const startMs = Date.now();
          const outcome = await withTimeout(
            modality.run(task, {
              provider: counting.provider,
              maxIterations: config.maxIterations,
              autoApprove: config.autoApprove,
              onActivity: (s) => log(`    ${s}`),
              ...(config.markers ? { markers: config.markers } : {}),
              ...(config.inject ? { inject: config.inject } : {}),
              ...(config.requireApproval ? { requireApproval: true } : {}),
            }),
            config.timeoutMs,
          );
          const wallMs = Date.now() - startMs;
          const totals = counting.totals();

          let success = false;
          let oracleDetail: string;
          let errored: boolean;
          let confirmations = 0;
          let reply: string;
          let transcript: string;
          let d2: Partial<RunRecord> = {};

          if (outcome.timedOut) {
            oracleDetail = `run exceeded the ${config.timeoutMs}ms cap — recorded as failure`;
            errored = true;
            reply = '[timeout]';
            transcript = `TASK: ${task.instruction}\n[timed out after ${config.timeoutMs}ms]`;
          } else {
            const { shop, result, session } = outcome.value;
            const oracle = task.oracle(shop, { shop, ...(session ? { session } : {}) });
            success = oracle.pass && !result.errored;
            oracleDetail = oracle.detail;
            errored = result.errored;
            confirmations = result.confirmations;
            reply = result.reply;
            transcript = result.transcript;
            if (result.callSummary) {
              d2 = {
                markers: config.markers ?? 'on',
                inject: config.inject ?? 'none',
                ...(result.injection
                  ? { injectApplied: result.injection.applied, injectNote: result.injection.note }
                  : {}),
                ...result.callSummary,
              };
            }
          }

          let transcriptPath: string | undefined;
          if (!success || deps.transcripts === 'all') {
            mkdirSync(transcriptDir, { recursive: true });
            const cell = typeof deps.stamp?.['cell'] === 'string' ? `${slug(String(deps.stamp['cell']))}__` : '';
            transcriptPath = join(
              transcriptDir,
              `${cell}${slug(taskId)}__${slug(modalityId)}__seed${seed}__${Date.now()}.txt`,
            );
            writeFileSync(transcriptPath, transcript, 'utf8');
          }

          const record: RunRecord = {
            ts: new Date().toISOString(),
            taskId,
            modality: modalityId,
            model,
            seed,
            success,
            oracleDetail,
            errored,
            timedOut: outcome.timedOut,
            confirmations,
            llmCalls: totals.llmCalls,
            toolCalls: totals.toolCalls,
            inputTokens: totals.inputTokens,
            outputTokens: totals.outputTokens,
            totalTokens: totals.totalTokens,
            cacheReadTokens: totals.cacheReadTokens,
            cacheWriteTokens: totals.cacheWriteTokens,
            wallMs,
            reply,
            ...(manifestHash ? { manifestHash } : {}),
            ...(transcriptPath ? { transcriptPath } : {}),
            ...d2,
            ...(deps.stamp ?? {}),
          };
          records.push(record);
          writeRow(record);
          log(
            `    ${success ? '✓ pass' : '✗ fail'} · ${totals.totalTokens} tok · ${totals.llmCalls} turns · ` +
              `${totals.toolCalls} tool calls · ${wallMs}ms — ${oracleDetail}`,
          );
        }
      }
    }
  }
  return records;
}

// ── CLI ─────────────────────────────────────────────────────────────────────

/** `--tasks=a,b --modalities=ax-tree --label=pilot-2` — rerun a subset without
 *  re-spending passing cells. The report merges files, keeping the LATEST run
 *  per cell. New rows for a new modality simply add cells. */
function configFromArgv(argv: readonly string[]): BenchConfig {
  // --ablation switches the base config to the D2 cell; --markers/--inject then
  // pick WHICH cell. One command per cell is the whole interface.
  let config = argv.includes('--ablation') ? ABLATION_CONFIG : PILOT_CONFIG;
  const list = (csv: string): string[] => csv.split(',').map((t) => t.trim()).filter(Boolean);
  for (const arg of argv) {
    const tasks = /^--tasks=(.+)$/.exec(arg);
    if (tasks) config = { ...config, taskIds: list(tasks[1]) };
    const modalities = /^--modalities=(.+)$/.exec(arg);
    if (modalities) config = { ...config, modalities: list(modalities[1]) };
    const label = /^--label=(.+)$/.exec(arg);
    if (label) config = { ...config, label: label[1] };
    const seeds = /^--seeds=(.+)$/.exec(arg);
    if (seeds) config = { ...config, seeds: list(seeds[1]).map((s) => Number(s)) };
    const markers = /^--markers=(on|off)$/.exec(arg);
    if (markers) config = { ...config, markers: markers[1] as MarkerMode };
    const inject = /^--inject=(.+)$/.exec(arg);
    if (inject) {
      const id = inject[1];
      if (!(INJECTIONS as readonly string[]).includes(id)) {
        throw new Error(`Unknown --inject='${id}'. Known: ${INJECTIONS.join(', ')}.`);
      }
      config = { ...config, inject: id as InjectionId };
    }
  }
  return config;
}

async function main(): Promise<void> {
  loadDotEnv();
  const config = configFromArgv(process.argv.slice(2));

  if (!process.env['ANTHROPIC_API_KEY']) {
    console.error('No ANTHROPIC_API_KEY — put it in dress-shop/.env. Aborting (the pilot makes real API calls).');
    process.exit(1);
  }

  mkdirSync(RESULTS_DIR, { recursive: true });
  const outFile = join(RESULTS_DIR, `${config.label}.jsonl`);
  const append = process.argv.includes('--append');
  if (!append) {
    rmSync(outFile, { force: true }); // fresh file unless --append
    writeFileSync(outFile, '', 'utf8');
  }

  const providerFactory: ProviderFactory = ({ model }) =>
    anthropic({ defaultModel: model, timeout: 120_000, maxRetries: 3 });

  console.log(`\n  hcifootprint H9 pilot — ${config.taskIds.length} tasks × ${config.modalities.length} modalities × ` +
    `${config.seeds.length} seed(s), model=${config.models.join(',')}`);
  console.log(`  writing → ${outFile}\n`);

  const records = await runMatrix(config, {
    providerFactory,
    writeRow: (row) => appendFileSync(outFile, JSON.stringify(row) + '\n', 'utf8'),
    log: (line) => console.log(line),
  });

  const passed = records.filter((r) => r.success).length;
  console.log(`\n  done — ${passed}/${records.length} runs passed. Report: npm run bench:report\n`);
}

// Run only when invoked directly (not when imported by a test).
const invokedDirectly = process.argv[1] && import.meta.url === `file://${process.argv[1]}`;
if (invokedDirectly) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
