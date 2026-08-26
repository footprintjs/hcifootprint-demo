/**
 * The D3 table — every number re-derived from bench/results/drift.jsonl and
 * nothing else. Run it against the frozen file and you get the paper's table; no
 * state, no re-run, no hidden constants.
 *
 * WHAT THE NUMBERS MEAN, stated where they are computed:
 *
 *   recall (per class, per checker)  of the mutants in this class, the share
 *                                    this checker fired on.
 *   precision (per checker)          fired-on-mutants ÷ (fired-on-mutants +
 *                                    fired-on-clean-runs). The clean app is put
 *                                    through the identical code path N times, so
 *                                    a false alarm has somewhere to land.
 *   false-positive rate              clean runs where the checker fired ÷ clean
 *                                    runs. In a deterministic study this also
 *                                    doubles as the flakiness measurement.
 *
 * A class whose recall is 0 is printed like any other. The corpus contains one
 * on purpose (effect-wrong-value), and a table that quietly dropped it would be
 * the dishonest version of this result.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RESULTS_DIR } from '../config.js';
import { CHECKERS, type Checker } from './checkers.js';
import { MUTATION_CLASSES, type MutationClass } from './mutations.js';
import type { DriftRecord } from './run-drift.js';

export function readDriftRecords(file: string): DriftRecord[] {
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as DriftRecord);
}

export interface ClassRow {
  readonly mutationClass: MutationClass;
  readonly n: number;
  readonly caught: number;
  readonly recall: number;
  readonly byChecker: Record<Checker, number>;
  readonly appBehaviourChanged: number;
  readonly interfaceChanged: number;
  readonly indistinguishable: number;
}

export interface CheckerRow {
  readonly checker: Checker;
  readonly firedOnMutants: number;
  readonly firedOnClean: number;
  readonly precision: number;
  readonly recall: number;
  readonly falsePositiveRate: number;
}

export interface DriftSummary {
  readonly mutants: number;
  readonly cleanRuns: number;
  readonly caught: number;
  readonly overallRecall: number;
  readonly overallPrecision: number;
  readonly falsePositiveRate: number;
  readonly nonDeterministicCleanRuns: number;
  readonly indistinguishableMutants: readonly string[];
  readonly classes: readonly ClassRow[];
  readonly checkers: readonly CheckerRow[];
}

export function summarise(records: readonly DriftRecord[]): DriftSummary {
  const mutants = records.filter((r) => r.kind === 'mutant');
  const clean = records.filter((r) => r.kind === 'clean');
  const ratio = (numerator: number, denominator: number): number => (denominator === 0 ? 0 : numerator / denominator);

  const classes = MUTATION_CLASSES.map((mutationClass): ClassRow => {
    const rows = mutants.filter((r) => r.mutationClass === mutationClass);
    return {
      mutationClass,
      n: rows.length,
      caught: rows.filter((r) => r.caught).length,
      recall: ratio(rows.filter((r) => r.caught).length, rows.length),
      byChecker: Object.fromEntries(
        CHECKERS.map((c) => [c, rows.filter((r) => r.fired[c]).length]),
      ) as Record<Checker, number>,
      appBehaviourChanged: rows.filter((r) => r.behaviourChanged).length,
      interfaceChanged: rows.filter((r) => r.interfaceChanged).length,
      indistinguishable: rows.filter((r) => !r.behaviourChanged && !r.interfaceChanged).length,
    };
  });

  const checkers = CHECKERS.map((checker): CheckerRow => {
    const firedOnMutants = mutants.filter((r) => r.fired[checker]).length;
    const firedOnClean = clean.filter((r) => r.fired[checker]).length;
    return {
      checker,
      firedOnMutants,
      firedOnClean,
      precision: ratio(firedOnMutants, firedOnMutants + firedOnClean),
      recall: ratio(firedOnMutants, mutants.length),
      falsePositiveRate: ratio(firedOnClean, clean.length),
    };
  });

  const caught = mutants.filter((r) => r.caught).length;
  const cleanFired = clean.filter((r) => r.caught).length;
  return {
    mutants: mutants.length,
    cleanRuns: clean.length,
    caught,
    overallRecall: ratio(caught, mutants.length),
    overallPrecision: ratio(caught, caught + cleanFired),
    falsePositiveRate: ratio(cleanFired, clean.length),
    // Any clean run that differs from the first is non-determinism, and every
    // other number in the table would be unreliable if this were not 0.
    nonDeterministicCleanRuns: clean.filter((r) => r.behaviourChanged || r.interfaceChanged).length,
    indistinguishableMutants: mutants.filter((r) => !r.behaviourChanged && !r.interfaceChanged).map((r) => r.id),
    classes,
    checkers,
  };
}

const pct = (value: number): string => `${(value * 100).toFixed(0)}%`;

function pad(cells: string[], widths: number[]): string {
  return cells.map((c, i) => c.padEnd(widths[i])).join('  ');
}

export function formatDriftTable(summary: DriftSummary): string {
  const lines: string[] = [];
  lines.push('D3 — drift detection by mutation class');
  lines.push(`${summary.mutants} mutants · ${summary.cleanRuns} clean runs · no model in the loop`);
  lines.push('═'.repeat(96));

  const w = [22, 4, 7, 8, 9, 9, 9, 9];
  lines.push(pad(['mutation class', 'n', 'recall', 'lint', 'harness', 'markers', 'app-diff', 'iface-diff'], w));
  lines.push(pad(w.map((x) => '─'.repeat(x)), w));
  for (const row of summary.classes) {
    lines.push(
      pad(
        [
          row.mutationClass,
          String(row.n),
          pct(row.recall),
          String(row.byChecker.lint),
          String(row.byChecker.harness),
          String(row.byChecker.markers),
          String(row.appBehaviourChanged),
          String(row.interfaceChanged),
        ],
        w,
      ),
    );
  }
  lines.push(pad(w.map((x) => '─'.repeat(x)), w));
  lines.push(
    pad(
      [
        'ALL',
        String(summary.mutants),
        pct(summary.overallRecall),
        ...CHECKERS.map((c) => String(summary.checkers.find((r) => r.checker === c)!.firedOnMutants)),
        String(summary.classes.reduce((sum, r) => sum + r.appBehaviourChanged, 0)),
        String(summary.classes.reduce((sum, r) => sum + r.interfaceChanged, 0)),
      ],
      w,
    ),
  );

  lines.push('');
  lines.push('Per checker (precision counts a false alarm on the clean app against it)');
  const cw = [10, 16, 14, 11, 9, 8];
  lines.push(pad(['checker', 'fired: mutants', 'fired: clean', 'precision', 'recall', 'FP rate'], cw));
  lines.push(pad(cw.map((x) => '─'.repeat(x)), cw));
  for (const row of summary.checkers) {
    lines.push(
      pad(
        [
          row.checker,
          `${row.firedOnMutants}/${summary.mutants}`,
          `${row.firedOnClean}/${summary.cleanRuns}`,
          pct(row.precision),
          pct(row.recall),
          pct(row.falsePositiveRate),
        ],
        cw,
      ),
    );
  }
  lines.push(pad(cw.map((x) => '─'.repeat(x)), cw));
  lines.push(
    pad(
      [
        'any',
        `${summary.caught}/${summary.mutants}`,
        `${Math.round(summary.falsePositiveRate * summary.cleanRuns)}/${summary.cleanRuns}`,
        pct(summary.overallPrecision),
        pct(summary.overallRecall),
        pct(summary.falsePositiveRate),
      ],
      cw,
    ),
  );

  lines.push('');
  lines.push(`Determinism: ${summary.nonDeterministicCleanRuns}/${summary.cleanRuns} clean runs differed from the first.`);
  const blindSpot = summary.classes.find((c) => c.mutationClass === 'effect-wrong-value');
  if (blindSpot) {
    lines.push(
      `Blind spot: effect-wrong-value — ${blindSpot.caught}/${blindSpot.n} caught, ` +
        `by lint ${blindSpot.byChecker.lint} / harness ${blindSpot.byChecker.harness} / markers ${blindSpot.byChecker.markers}. ` +
        'The declared writes DO land; only their values are wrong, and effectVerified asks whether the keys moved, ' +
        'never whether they moved to the right thing. Anything caught in this class was caught DOWNSTREAM — a wrong ' +
        'value emptying a later guard — not by any check that reads values.',
    );
  }
  if (summary.indistinguishableMutants.length > 0) {
    lines.push('');
    lines.push('⚠ CORPUS BUGS — these mutants changed nothing observable, so no checker could have caught them:');
    for (const id of summary.indistinguishableMutants) lines.push(`   ${id}`);
  }
  return lines.join('\n');
}

function main(): void {
  const file = process.argv.find((a) => a.endsWith('.jsonl')) ?? join(RESULTS_DIR, 'drift.jsonl');
  if (!existsSync(file)) {
    console.error(`No drift results at ${file}. Run \`npm run bench:drift\` first.`);
    process.exit(1);
  }
  console.log(`\nReading ${file}\n`);
  console.log(formatDriftTable(summarise(readDriftRecords(file))));
  console.log('');
}

const invokedDirectly = process.argv[1] && import.meta.url === `file://${process.argv[1]}`;
if (invokedDirectly) main();
