/**
 * D2 — THE PAID MARKER-ABLATION GRID, budget-capped.
 *
 * The full cross product is {4 tasks × 2 arms × 3 injections × 5 seeds} = 120
 * runs. This driver runs it, appends one JSONL row per run to
 * bench/results/ablation.jsonl, and archives EVERY transcript (not just
 * failures) — a scoring table nobody can re-read the runs behind is not
 * evidence.
 *
 * TWO THINGS THIS FILE IS CAREFUL ABOUT.
 *
 *   THE ORDER IS SEED-MAJOR. Each seed runs the WHOLE 6-cell × 4-task block
 *   before the next seed starts. So if the budget stops the grid, what has run
 *   is a COMPLETE balanced grid at fewer repetitions — never three arms and a
 *   half. The alternative (cell-major) would have made an early stop
 *   uninterpretable, which is the same as unusable.
 *
 *   SPEND IS MEASURED, NOT ESTIMATED. Every row carries the token counts the
 *   API itself reported (bench/token-provider.ts reads them off the provider
 *   boundary). Cost is those counts times the published per-token rates below.
 *   Before each seed block the driver projects the block's cost from the
 *   measured cost-per-run so far; if finishing it would cross the cap it stops
 *   and says so, rather than discovering the overrun afterwards.
 *
 * The cap is a HARD stop, not a target. Stopping early with a smaller honest
 * grid is a reportable outcome; a silent overrun is not.
 */
import { appendFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { benchProvider } from '../anthropic-client.js';
import { loadDotEnv } from '../../src/chatbot/env.js';
import { runMatrix, type ProviderFactory, type RunRecord } from '../run.js';
import { ABLATION_CONFIG, ABLATION_SEEDS, RESULTS_DIR } from '../config.js';
import { INJECTIONS, type InjectionId } from './inject.js';
import type { MarkerMode } from './strip.js';

/**
 * claude-haiku-4-5 list price, USD per token (Anthropic published rates:
 * $1 / MTok input, $5 / MTok output; cache reads $0.10, cache writes $1.25).
 * The pilot measured zero cache tokens on this workload — the terms are kept
 * anyway so a future cached run is still costed correctly rather than silently
 * under-reported.
 */
export const HAIKU_45_USD_PER_TOKEN = {
  input: 1 / 1_000_000,
  output: 5 / 1_000_000,
  cacheRead: 0.1 / 1_000_000,
  cacheWrite: 1.25 / 1_000_000,
} as const;

/** What one recorded run cost, from the token counts the API reported. */
export function costOf(row: {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
}): number {
  return (
    row.inputTokens * HAIKU_45_USD_PER_TOKEN.input +
    row.outputTokens * HAIKU_45_USD_PER_TOKEN.output +
    (row.cacheReadTokens ?? 0) * HAIKU_45_USD_PER_TOKEN.cacheRead +
    (row.cacheWriteTokens ?? 0) * HAIKU_45_USD_PER_TOKEN.cacheWrite
  );
}

export const ABLATION_ARMS: readonly MarkerMode[] = ['on', 'off'];
/** The grid's cells, in the order one seed block runs them. */
export function gridCells(): { markers: MarkerMode; inject: InjectionId }[] {
  const cells: { markers: MarkerMode; inject: InjectionId }[] = [];
  for (const markers of ABLATION_ARMS) for (const inject of INJECTIONS) cells.push({ markers, inject });
  return cells;
}

/** `<markers>|<inject>` — the cell id stamped on every row. */
export const cellId = (markers: MarkerMode, inject: InjectionId): string => `markers-${markers}|inject-${inject}`;

export interface BudgetState {
  readonly spentUsd: number;
  readonly runs: number;
  readonly capUsd: number;
}

/** Would finishing `runsAhead` more runs, at the cost-per-run measured so far, cross the cap? */
export function wouldExceed(state: BudgetState, runsAhead: number): boolean {
  if (state.runs === 0) return false; // nothing measured yet — the first block always runs
  const perRun = state.spentUsd / state.runs;
  return state.spentUsd + perRun * runsAhead > state.capUsd;
}

const OUT_FILE = join(RESULTS_DIR, 'ablation.jsonl');
const TRANSCRIPT_DIR = join(RESULTS_DIR, 'ablation-transcripts');

async function main(): Promise<void> {
  loadDotEnv();
  if (!process.env['ANTHROPIC_API_KEY']) {
    console.error('No ANTHROPIC_API_KEY — put it in dress-shop/.env. Aborting (D2 makes real API calls).');
    process.exit(1);
  }

  const capArg = /^--cap=(.+)$/.exec(process.argv.find((a) => a.startsWith('--cap=')) ?? '')?.[1];
  const capUsd = capArg ? Number(capArg) : 10;
  const seeds = [...ABLATION_SEEDS];
  const cells = gridCells();
  const tasks = ABLATION_CONFIG.taskIds;
  const runsPerSeedBlock = cells.length * tasks.length;
  const totalRuns = runsPerSeedBlock * seeds.length;

  mkdirSync(RESULTS_DIR, { recursive: true });
  mkdirSync(TRANSCRIPT_DIR, { recursive: true });

  // Append-only: an existing file is resumed, never truncated. Rows already on
  // disk count against the budget, so a resumed run cannot overspend the cap.
  let spentUsd = 0;
  let runs = 0;
  const doneKeys = new Set<string>();
  if (existsSync(OUT_FILE)) {
    for (const line of readFileSync(OUT_FILE, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      const row = JSON.parse(line) as RunRecord;
      spentUsd += costOf(row);
      runs++;
      doneKeys.add(`${row.cell}|${row.taskId}|${row.seed}`);
    }
    console.log(`  resuming: ${runs} rows already on disk, $${spentUsd.toFixed(3)} already spent`);
  }

  const providerFactory: ProviderFactory = ({ model }) => benchProvider({ model });

  console.log(
    `\n  D2 marker ablation — ${tasks.length} tasks × ${ABLATION_ARMS.length} arms × ${INJECTIONS.length} injections ` +
      `× ${seeds.length} seeds = ${totalRuns} runs, model=${ABLATION_CONFIG.models.join(',')}`,
  );
  console.log(`  hard budget cap $${capUsd.toFixed(2)} · writing → ${OUT_FILE}\n`);

  let stopped: string | null = null;
  const startedAt = Date.now();

  for (const seed of seeds) {
    const remainingInBlock = cells.reduce(
      (n, c) => n + tasks.filter((t) => !doneKeys.has(`${cellId(c.markers, c.inject)}|${t}|${seed}`)).length,
      0,
    );
    if (remainingInBlock === 0) continue;
    if (wouldExceed({ spentUsd, runs, capUsd }, remainingInBlock)) {
      stopped =
        `stopped before seed ${seed}: finishing it would need ~$${((spentUsd / runs) * remainingInBlock).toFixed(2)} more, ` +
        `and $${spentUsd.toFixed(2)} is already spent against a $${capUsd.toFixed(2)} cap`;
      break;
    }

    for (const { markers, inject } of cells) {
      const cell = cellId(markers, inject);
      const todo = tasks.filter((t) => !doneKeys.has(`${cell}|${t}|${seed}`));
      if (todo.length === 0) continue;
      if (spentUsd > capUsd) {
        stopped = `hard stop mid-block: $${spentUsd.toFixed(2)} spent, cap $${capUsd.toFixed(2)}`;
        break;
      }

      console.log(`\n── seed ${seed} · ${cell} ────────────────────────────`);
      await runMatrix(
        { ...ABLATION_CONFIG, taskIds: todo, seeds: [seed], markers, inject },
        {
          providerFactory,
          transcriptDir: TRANSCRIPT_DIR,
          transcripts: 'all',
          stamp: { cell },
          writeRow: (row) => {
            appendFileSync(OUT_FILE, JSON.stringify(row) + '\n', 'utf8');
            spentUsd += costOf(row);
            runs++;
            doneKeys.add(`${cell}|${row.taskId}|${row.seed}`);
          },
          log: (line) => console.log(line),
        },
      );
      console.log(`    running total: ${runs}/${totalRuns} runs · $${spentUsd.toFixed(3)} of $${capUsd.toFixed(2)}`);
    }
    if (stopped) break;
  }

  const minutes = ((Date.now() - startedAt) / 60_000).toFixed(1);
  console.log(`\n  done — ${runs}/${totalRuns} runs, $${spentUsd.toFixed(3)} spent, ${minutes} min.`);
  if (stopped) console.log(`  BUDGET: ${stopped}`);
  console.log(`  score it: npx tsx bench/ablation/score.ts\n`);
}

const invokedDirectly = process.argv[1] && import.meta.url === `file://${process.argv[1]}`;
if (invokedDirectly) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
