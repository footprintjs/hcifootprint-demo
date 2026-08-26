/**
 * THE THREE CHECKERS, and what each is allowed to say.
 *
 * Every verdict here is BASELINE-FREE: a checker fires on its own signal, the
 * way it would in a CI job on a real app, where nobody has a mutation-free twin
 * to diff against. That is what makes a false positive meaningful — the clean
 * app is run through the identical code path, and anything it raises is a false
 * alarm, not a subtraction.
 *
 *   lint      lintGraph(graph) — STATIC, no app, no run. Fires on any finding at
 *             warning or above. Advisory 'info' notes are excluded on purpose:
 *             they describe a graph that is merely untidy, and counting them
 *             would make the clean app a permanent false positive.
 *
 *   harness   testApp(...).report().ok — the library's own release-readiness
 *             verdict after the probe: did any action's settled delta fail to
 *             cover the writes it declared.
 *
 *   markers   the runtime honesty markers a driver can read WITHOUT a baseline:
 *             a refused fire, an effect the session could not corroborate, or a
 *             declared destination that was claimed and never observed. This is
 *             the channel D2 ablates, scored here on drift instead of on agents.
 *
 * Nothing in this file knows which mutation is running. It is handed an
 * observation and a graph and reports what it sees.
 */
import { lintGraph } from 'hcifootprint/testing';
import type { LintFinding } from 'hcifootprint/testing';
import { dressShopGraph } from '../../src/agent-layer/graph.js';
import { project } from '../../src/agent-layer/connect.js';
import { DressShop } from '../../src/app/shop.js';
import type { Mutation } from './mutations.js';
import type { ProbeObservation } from './probe.js';

export const CHECKERS = ['lint', 'harness', 'markers'] as const;
export type Checker = (typeof CHECKERS)[number];

export interface CheckerVerdict {
  /** True when this checker reported drift. */
  readonly fired: boolean;
  /** The evidence, as short stable strings (what a reader would be shown). */
  readonly signals: readonly string[];
}

export type Verdicts = Record<Checker, CheckerVerdict>;

/** The initial projected state — declared to the linter so a dead key is provable, not merely unproven. */
function initialStateKeys(): string[] {
  return Object.keys(project(new DressShop().state));
}

function lintCheck(mutation?: Mutation): CheckerVerdict {
  const graph = dressShopGraph(mutation?.declaration);
  const findings: LintFinding[] = lintGraph(graph, { initialState: initialStateKeys(), startPage: 'home' });
  const actionable = findings.filter((f) => f.severity !== 'info');
  return {
    fired: actionable.length > 0,
    signals: actionable.map((f) => `${f.code}:${f.affordance ?? f.page ?? f.journey ?? ''}`).sort(),
  };
}

function harnessCheck(observation: ProbeObservation): CheckerVerdict {
  return {
    fired: !observation.report.ok,
    signals: observation.report.effectDrift.map((id) => `effect-drift:${id}`),
  };
}

function markerCheck(observation: ProbeObservation): CheckerVerdict {
  const signals: string[] = [];
  for (const step of observation.steps) {
    if (!step.ok) signals.push(`refused:${step.step}:${step.reason}`);
  }
  for (const t of observation.transitions) {
    if (t.effectVerified === false) signals.push(`uncorroborated-effect:${t.affordanceId}`);
    if (t.declaredDestination !== null && t.arrival !== 'observed') {
      signals.push(`arrival-unconfirmed:${t.affordanceId}→${t.declaredDestination}`);
    }
  }
  return { fired: signals.length > 0, signals: signals.sort() };
}

/** Run all three checkers over one probe observation. */
export function runCheckers(observation: ProbeObservation, mutation?: Mutation): Verdicts {
  return {
    lint: lintCheck(mutation),
    harness: harnessCheck(observation),
    markers: markerCheck(observation),
  };
}
