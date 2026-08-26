/**
 * D3 runner — the whole drift study, free and deterministic.
 *
 * It runs the clean app N times (the false-alarm measurement: anything a checker
 * says about an app with no planted drift is a false positive, and any variation
 * between the N runs is non-determinism, which would make every other number
 * unreliable), then every mutant in the corpus once, and writes one JSONL row
 * per run to bench/results/drift.jsonl.
 *
 * No LLM, no network, no browser. `npm run bench:drift` then
 * `npm run bench:drift-report` re-derives every number in the paper's table from
 * that file alone.
 */
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { RESULTS_DIR } from '../config.js';
import { mutationCorpus, type MutationClass } from './mutations.js';
import { behaviourFingerprint, interfaceFingerprint, probe } from './probe.js';
import { runCheckers, CHECKERS, type Checker } from './checkers.js';

/** How many times the clean app is checked (the false-positive denominator). */
export const CLEAN_REPETITIONS = 20;

export interface DriftRecord {
  readonly kind: 'clean' | 'mutant';
  /** 'clean#3' or the mutation id. */
  readonly id: string;
  readonly mutationClass: MutationClass | null;
  readonly target: string | null;
  readonly description: string;
  /** The corpus's PRIOR about which checker sees it — recorded, never scored. */
  readonly expectedCatch: string | null;
  /** Did the APP behave differently from the clean run? (Corpus validity, not detection.) */
  readonly behaviourChanged: boolean | null;
  /** Did what the LIBRARY SAID about the run differ from the clean run? */
  readonly interfaceChanged: boolean | null;
  /** Per-checker verdict. */
  readonly fired: Record<Checker, boolean>;
  /** Per-checker evidence. */
  readonly signals: Record<Checker, readonly string[]>;
  /** Caught by at least one checker. */
  readonly caught: boolean;
}

export async function runDriftStudy(): Promise<DriftRecord[]> {
  const records: DriftRecord[] = [];

  const cleanRuns = [];
  for (let i = 0; i < CLEAN_REPETITIONS; i++) cleanRuns.push(await probe());
  const cleanFingerprint = behaviourFingerprint(cleanRuns[0]);
  const cleanInterface = interfaceFingerprint(cleanRuns[0]);

  cleanRuns.forEach((observation, i) => {
    const verdicts = runCheckers(observation);
    records.push({
      kind: 'clean',
      id: `clean#${i + 1}`,
      mutationClass: null,
      target: null,
      description: 'the shipped app and the shipped declaration, with nothing changed',
      expectedCatch: null,
      behaviourChanged: behaviourFingerprint(observation) !== cleanFingerprint,
      interfaceChanged: interfaceFingerprint(observation) !== cleanInterface,
      fired: verdictMap(verdicts, (v) => v.fired),
      signals: verdictMap(verdicts, (v) => v.signals),
      caught: CHECKERS.some((c) => verdicts[c].fired),
    });
  });

  for (const mutation of mutationCorpus()) {
    const observation = await probe(mutation);
    const verdicts = runCheckers(observation, mutation);
    records.push({
      kind: 'mutant',
      id: mutation.id,
      mutationClass: mutation.class,
      target: mutation.target,
      description: mutation.description,
      expectedCatch: mutation.expectedCatch,
      behaviourChanged: behaviourFingerprint(observation) !== cleanFingerprint,
      interfaceChanged: interfaceFingerprint(observation) !== cleanInterface,
      fired: verdictMap(verdicts, (v) => v.fired),
      signals: verdictMap(verdicts, (v) => v.signals),
      caught: CHECKERS.some((c) => verdicts[c].fired),
    });
  }

  return records;
}

function verdictMap<T>(
  verdicts: Record<Checker, { fired: boolean; signals: readonly string[] }>,
  pick: (v: { fired: boolean; signals: readonly string[] }) => T,
): Record<Checker, T> {
  return Object.fromEntries(CHECKERS.map((c) => [c, pick(verdicts[c])])) as Record<Checker, T>;
}

async function main(): Promise<void> {
  mkdirSync(RESULTS_DIR, { recursive: true });
  const outFile = join(RESULTS_DIR, 'drift.jsonl');
  rmSync(outFile, { force: true });
  writeFileSync(outFile, '', 'utf8');

  const corpus = mutationCorpus();
  console.log(`\n  D3 drift study — ${CLEAN_REPETITIONS} clean runs + ${corpus.length} mutants, no model in the loop`);
  console.log(`  writing → ${outFile}\n`);

  const records = await runDriftStudy();
  for (const record of records) appendFileSync(outFile, JSON.stringify(record) + '\n', 'utf8');

  const mutants = records.filter((r) => r.kind === 'mutant');
  // A mutant is only a corpus bug when NOTHING moved — not the app, not what
  // the library said about it. Silent-but-marked drift is the point, not a bug.
  const survived = mutants.filter((r) => !r.behaviourChanged && !r.interfaceChanged);
  console.log(
    `  ${mutants.length} mutants · caught ${mutants.filter((r) => r.caught).length} · ` +
      `app behaviour changed in ${mutants.filter((r) => r.behaviourChanged).length} · ` +
      `what the library said changed in ${mutants.filter((r) => r.interfaceChanged).length}`,
  );
  if (survived.length > 0) {
    console.log('  ⚠ these mutants changed NOTHING observable — a corpus bug, not a checker miss:');
    for (const row of survived) console.log(`      ${row.id}`);
  }
  console.log('\n  table: npm run bench:drift-report\n');
}

const invokedDirectly = process.argv[1] && import.meta.url === `file://${process.argv[1]}`;
if (invokedDirectly) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
