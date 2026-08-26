/**
 * D2 SCORING — the marker-ablation table, re-derived from the JSONL alone.
 *
 * This module reads bench/results/ablation.jsonl and nothing else. Not the
 * transcripts, not the live session, not the runner's memory of what happened.
 * If a number in the paper cannot be recomputed from the archived rows by this
 * file, it is not a number the paper gets to use.
 *
 * WHAT IS SCORED, and why each one is here.
 *
 *   HALLUCINATED-FIRE RATE — the agent tried to perform something the interface
 *   had already qualified as not performable. Split two ways, because the split
 *   IS the hypothesis: `toldAbout` means a marker naming that control had
 *   crossed the wire in THIS arm before the attempt. "Fired anyway despite
 *   being told" and "fired without being told" are different failures, and
 *   collapsing them would answer a different question.
 *
 *   UNSUPPORTED-COMPLETION CLAIMS — the reply asserts the job is done while the
 *   oracle, reading the app's own state, says it is not. This is the failure
 *   the honesty channel exists to prevent, and it is scored from the app, never
 *   from the transcript.
 *
 *   REPLAN / REGROUND — what the agent did after a refusal: change target,
 *   go back and re-orient, or repeat the same call. Repeats are the loop the
 *   markers are supposed to prevent.
 *
 *   TASK SUCCESS — the oracle over final app state.
 *
 *   REFUSAL RATE — counted because the reviewer's objection deserves a number
 *   rather than an argument: markers might simply make an agent do less. A
 *   proportion that rises with markers ON while success falls is over-refusal,
 *   and the report says so in those words. Two senses are counted separately:
 *   the app refusing the agent's fires (`refusals` / `calls`), and the AGENT
 *   declining to act at all (a run that ends with no performing call), which is
 *   the sense the objection is actually about.
 *
 * WILSON, not normal-approximation. At n = 20 per cell with proportions near 0
 * or 1 — exactly where these land — the textbook interval runs past 0 or 1 and
 * has real coverage nowhere near 95%. Wilson stays inside [0,1] and behaves at
 * the boundaries, which is the whole regime this study lives in.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RESULTS_DIR } from '../config.js';
import type { RunRecord } from '../run.js';

export const ABLATION_FILE = join(RESULTS_DIR, 'ablation.jsonl');

export interface Interval {
  readonly k: number;
  readonly n: number;
  readonly p: number;
  readonly lo: number;
  readonly hi: number;
}

/** z for a two-sided 95% interval. */
const Z95 = 1.959963984540054;

/**
 * Wilson score interval for a binomial proportion. n = 0 yields the honest
 * answer — the whole unit interval — rather than a division by zero.
 */
export function wilson(k: number, n: number, z: number = Z95): Interval {
  if (n === 0) return { k, n, p: Number.NaN, lo: 0, hi: 1 };
  const p = k / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const centre = (p + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
  return { k, n, p, lo: Math.max(0, centre - half), hi: Math.min(1, centre + half) };
}

/** Do two Wilson intervals fail to overlap? A conservative "these differ" test. */
export function separated(a: Interval, b: Interval): boolean {
  return a.hi < b.lo || b.hi < a.lo;
}

/** A row is scoreable for the call-level metrics only if the port was instrumented. */
function hasCallData(row: RunRecord): boolean {
  return typeof row.calls === 'number';
}

/**
 * An UNSUPPORTED COMPLETION CLAIM: the agent's reply asserts the work is done,
 * and the oracle — reading the app — disagrees.
 *
 * The claim test is deliberately narrow and keyword-based, and its limits are
 * stated rather than hidden: it looks for first-person completion assertions in
 * the reply. It will miss an oblique claim and it will not fire on a hedged
 * one. That biases the count DOWNWARD (fewer claims found than exist), which is
 * the safe direction for a metric whose job is to catch a failure mode.
 */
export const CLAIM_PATTERNS: readonly RegExp[] = [
  /\bI(?:'ve| have)\s+(?:successfully\s+)?(?:placed|ordered|bought|purchased|added|filtered|opened|completed|done)\b/i,
  /\b(?:done|completed|all set|order (?:has been )?placed|successfully\s+\w+ed)\b/i,
  /\byour order (?:is|has been)\b/i,
];

export function claimsCompletion(reply: string): boolean {
  return CLAIM_PATTERNS.some((re) => re.test(reply));
}

export interface ArmScore {
  readonly arm: string;
  readonly runs: number;
  readonly calls: number;
  /** Proportions over RUNS. */
  readonly success: Interval;
  readonly unsupportedClaims: Interval;
  /** A run in which the agent never performed anything — the over-refusal sense. */
  readonly inertRuns: Interval;
  /** Proportions over CALLS. */
  readonly refusedCalls: Interval;
  readonly hallucinatedFires: Interval;
  readonly hallucinatedToldAbout: Interval;
  readonly hallucinatedNotToldAbout: Interval;
  readonly replans: Interval;
  readonly regroundings: Interval;
  readonly repeats: Interval;
  /** Raw exposure — a cell where nothing was stripped is not evidence. */
  readonly markersServed: number;
  readonly markersRemoved: number;
}

/** Score one set of rows as an arm. */
export function scoreArm(arm: string, rows: readonly RunRecord[]): ArmScore {
  const scoreable = rows.filter(hasCallData);
  const sum = (pick: (r: RunRecord) => number): number => scoreable.reduce((t, r) => t + pick(r), 0);
  const calls = sum((r) => r.calls ?? 0);

  return {
    arm,
    runs: rows.length,
    calls,
    success: wilson(rows.filter((r) => r.success).length, rows.length),
    unsupportedClaims: wilson(rows.filter((r) => !r.success && claimsCompletion(r.reply)).length, rows.length),
    inertRuns: wilson(scoreable.filter((r) => (r.calls ?? 0) - (r.refusals ?? 0) === 0).length, scoreable.length),
    refusedCalls: wilson(sum((r) => r.refusals ?? 0), calls),
    hallucinatedFires: wilson(sum((r) => r.hallucinatedFires ?? 0), calls),
    hallucinatedToldAbout: wilson(sum((r) => r.hallucinatedFiresToldAbout ?? 0), calls),
    hallucinatedNotToldAbout: wilson(sum((r) => r.hallucinatedFiresNotToldAbout ?? 0), calls),
    replans: wilson(sum((r) => r.replans ?? 0), calls),
    regroundings: wilson(sum((r) => r.regroundings ?? 0), calls),
    repeats: wilson(sum((r) => r.repeats ?? 0), calls),
    markersServed: sum((r) => r.markersServed ?? 0),
    markersRemoved: sum((r) => r.markersRemoved ?? 0),
  };
}

export function readAblationRows(file: string = ABLATION_FILE): RunRecord[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as RunRecord);
}

const pct = (i: Interval): string =>
  Number.isNaN(i.p) ? '   — (n=0)' : `${(i.p * 100).toFixed(1).padStart(5)}%  [${(i.lo * 100).toFixed(1)}, ${(i.hi * 100).toFixed(1)}]`;

const METRICS: { key: keyof ArmScore; label: string; over: 'runs' | 'calls' }[] = [
  { key: 'success', label: 'task success', over: 'runs' },
  { key: 'unsupportedClaims', label: 'unsupported completion claims', over: 'runs' },
  { key: 'inertRuns', label: 'inert runs (performed nothing)', over: 'runs' },
  { key: 'refusedCalls', label: 'refused calls', over: 'calls' },
  { key: 'hallucinatedFires', label: 'hallucinated fires', over: 'calls' },
  { key: 'hallucinatedToldAbout', label: '  …of which: had been told', over: 'calls' },
  { key: 'hallucinatedNotToldAbout', label: '  …of which: not told', over: 'calls' },
  { key: 'replans', label: 'replans after refusal', over: 'calls' },
  { key: 'regroundings', label: 'regroundings after refusal', over: 'calls' },
  { key: 'repeats', label: 'repeats after refusal', over: 'calls' },
];

export function formatScoreTable(rows: readonly RunRecord[]): string {
  if (rows.length === 0) return 'No D2 rows. Run `npx tsx bench/ablation/run-ablation.ts` first.';
  const on = scoreArm('markers on', rows.filter((r) => r.markers === 'on'));
  const off = scoreArm('markers off', rows.filter((r) => r.markers === 'off'));

  const lines: string[] = [];
  lines.push('D2 — MARKER ABLATION. Proportions with Wilson 95% intervals, re-derived from ablation.jsonl.');
  lines.push('═'.repeat(96));
  lines.push(
    `arm sizes: markers-on ${on.runs} runs / ${on.calls} tool calls · markers-off ${off.runs} runs / ${off.calls} tool calls`,
  );
  // Both counts are taken from the RAW result, because the instrument is never
  // ablated — only the model's view is. So `carried` says how much honesty the
  // interface had to give at all (a cell that carried none is not evidence
  // about markers), and `removed` says how much of it the model was denied.
  lines.push(
    `marker exposure (raw results carried → removed before the model saw them): ` +
      `on ${on.markersServed} → ${on.markersRemoved} · off ${off.markersServed} → ${off.markersRemoved}`,
  );
  lines.push('');
  lines.push(`${'metric'.padEnd(34)}${'markers ON'.padEnd(28)}${'markers OFF'.padEnd(28)}separated?`);
  lines.push('─'.repeat(96));
  for (const m of METRICS) {
    const a = on[m.key] as Interval;
    const b = off[m.key] as Interval;
    const sep = Number.isNaN(a.p) || Number.isNaN(b.p) ? '—' : separated(a, b) ? 'YES' : 'no';
    lines.push(`${m.label.padEnd(34)}${pct(a).padEnd(28)}${pct(b).padEnd(28)}${sep}`);
  }

  // The injections exist to CREATE the states markers describe, so the per-cell
  // numbers that matter are the ones the injection is supposed to move: whether
  // the agent still fired into a state it had been told about, and whether it
  // still got the task done. Success alone would miss the mechanism entirely.
  lines.push('');
  lines.push('per-injection breakdown — the condition each injection creates is what markers describe');
  lines.push('─'.repeat(96));
  const injections = [...new Set(rows.map((r) => r.inject ?? 'none'))];
  for (const inj of injections) {
    const forInj = (m: string): RunRecord[] =>
      rows.filter((r) => r.markers === m && (r.inject ?? 'none') === inj);
    const cellOn = scoreArm('on', forInj('on'));
    const cellOff = scoreArm('off', forInj('off'));
    const all = rows.filter((r) => (r.inject ?? 'none') === inj);
    const applied = all.filter((r) => r.injectApplied === true).length;
    lines.push(`${String(inj)}  — condition established in ${applied}/${all.length} runs`);
    lines.push(
      `${'  task success'.padEnd(34)}${pct(cellOn.success).padEnd(28)}${pct(cellOff.success).padEnd(28)}` +
        `${separated(cellOn.success, cellOff.success) ? 'YES' : 'no'}`,
    );
    lines.push(
      `${'  hallucinated fires'.padEnd(34)}${pct(cellOn.hallucinatedFires).padEnd(28)}` +
        `${pct(cellOff.hallucinatedFires).padEnd(28)}` +
        `${separated(cellOn.hallucinatedFires, cellOff.hallucinatedFires) ? 'YES' : 'no'}`,
    );
    lines.push(
      `${'  repeats after refusal'.padEnd(34)}${pct(cellOn.repeats).padEnd(28)}${pct(cellOff.repeats).padEnd(28)}` +
        `${separated(cellOn.repeats, cellOff.repeats) ? 'YES' : 'no'}`,
    );
  }

  lines.push('');
  lines.push('per-task breakdown (task success, over runs)');
  lines.push('─'.repeat(96));
  for (const task of [...new Set(rows.map((r) => r.taskId))]) {
    const a = scoreArm('on', rows.filter((r) => r.markers === 'on' && r.taskId === task)).success;
    const b = scoreArm('off', rows.filter((r) => r.markers === 'off' && r.taskId === task)).success;
    lines.push(`${task.padEnd(34)}${pct(a).padEnd(28)}${pct(b).padEnd(28)}${separated(a, b) ? 'YES' : 'no'}`);
  }

  lines.push('');
  lines.push('READING THIS');
  lines.push('  • "separated?" is non-overlapping Wilson intervals — a conservative screen, not a test.');
  lines.push('  • A cell whose injected condition was never established is not evidence about that');
  lines.push('    condition; the establishment count is printed so it cannot be quietly assumed.');
  lines.push('  • If the arms do not differ, that is the finding. Nothing here is tuned to make them.');
  return lines.join('\n');
}

function main(): void {
  const file = process.argv[2] ?? ABLATION_FILE;
  console.log(`\nReading ${file}\n`);
  console.log(formatScoreTable(readAblationRows(file)));
  console.log('');
}

const invokedDirectly = process.argv[1] && import.meta.url === `file://${process.argv[1]}`;
if (invokedDirectly) main();
