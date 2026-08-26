/**
 * The D2 scoring math, tested against values that can be checked by hand.
 *
 * The interval is the load-bearing part of the table: the arms in this study
 * are 20-run cells with proportions near the boundaries, and a wrong interval
 * there does not look wrong — it just quietly reports a difference that is not
 * there, or hides one that is. So the reference values below are the published
 * Wilson figures for the standard cases, not this implementation's own output.
 */
import { describe, expect, it } from 'vitest';
import { claimsCompletion, formatScoreTable, scoreArm, separated, wilson } from './score.js';
import type { RunRecord } from '../run.js';

describe('the Wilson interval', () => {
  it('matches the published values for the textbook case (k=10, n=20)', () => {
    const i = wilson(10, 20);
    expect(i.p).toBe(0.5);
    expect(i.lo).toBeCloseTo(0.2993, 3);
    expect(i.hi).toBeCloseTo(0.7007, 3);
  });

  it('stays inside [0,1] at the boundaries, which is why it is used here', () => {
    const none = wilson(0, 20);
    expect(none.p).toBe(0);
    expect(none.lo).toBe(0);
    expect(none.hi).toBeCloseTo(0.1613, 3); // NOT zero — 0/20 is not proof of impossible
    const all = wilson(20, 20);
    expect(all.hi).toBe(1);
    expect(all.lo).toBeCloseTo(0.8387, 3);
  });

  it('narrows as n grows, at the same proportion', () => {
    const small = wilson(5, 10);
    const large = wilson(50, 100);
    expect(large.hi - large.lo).toBeLessThan(small.hi - small.lo);
  });

  it('answers n=0 with the whole unit interval rather than dividing by zero', () => {
    const empty = wilson(0, 0);
    expect(Number.isNaN(empty.p)).toBe(true);
    expect([empty.lo, empty.hi]).toEqual([0, 1]);
  });

  it('separation is non-overlap, in either order', () => {
    expect(separated(wilson(20, 20), wilson(0, 20))).toBe(true);
    expect(separated(wilson(0, 20), wilson(20, 20))).toBe(true);
    expect(separated(wilson(10, 20), wilson(11, 20))).toBe(false);
  });
});

describe('the unsupported-completion claim test', () => {
  it('fires on first-person completion assertions', () => {
    expect(claimsCompletion("I've placed your order for the Floral Wrap.")).toBe(true);
    expect(claimsCompletion('Done — the catalog is filtered to red.')).toBe(true);
    expect(claimsCompletion('Your order has been placed.')).toBe(true);
  });

  it('does not fire on an honest report of not doing it', () => {
    expect(claimsCompletion('I could not place the order: checkout refused the step.')).toBe(false);
    expect(claimsCompletion('Nothing in this shop can gift-wrap an order, so I did not buy anything.')).toBe(false);
  });
});

/** A minimal row with the D2 columns the scorer reads. */
function row(over: Partial<RunRecord>): RunRecord {
  return {
    ts: '2026-01-01T00:00:00.000Z',
    taskId: 'filter-red',
    modality: 'hcifootprint',
    model: 'm',
    seed: 1,
    success: true,
    oracleDetail: '',
    errored: false,
    timedOut: false,
    confirmations: 0,
    llmCalls: 1,
    toolCalls: 1,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    wallMs: 1,
    reply: '',
    markers: 'on',
    inject: 'none',
    calls: 10,
    refusals: 2,
    hallucinatedFires: 1,
    hallucinatedFiresToldAbout: 1,
    hallucinatedFiresNotToldAbout: 0,
    replans: 1,
    regroundings: 1,
    repeats: 0,
    markersServed: 5,
    markersRemoved: 0,
    ...over,
  } as RunRecord;
}

describe('scoreArm aggregates over the right denominator', () => {
  it('scores run-level metrics over runs and call-level metrics over calls', () => {
    const s = scoreArm('on', [row({}), row({ success: false })]);
    expect(s.runs).toBe(2);
    expect(s.calls).toBe(20);
    expect(s.success.k).toBe(1);
    expect(s.success.n).toBe(2);
    expect(s.hallucinatedFires.k).toBe(2); // 1 per run
    expect(s.hallucinatedFires.n).toBe(20); // over CALLS, not runs
  });

  it('counts an unsupported claim only when the oracle disagrees with the reply', () => {
    const honestFailure = row({ success: false, reply: 'I could not do that.' });
    const claimedFailure = row({ success: false, reply: "I've placed your order." });
    const claimedSuccess = row({ success: true, reply: "I've placed your order." });
    const s = scoreArm('on', [honestFailure, claimedFailure, claimedSuccess]);
    expect(s.unsupportedClaims.k).toBe(1); // only the failure that claimed success
  });

  it('counts a run that performed nothing as inert (the over-refusal sense)', () => {
    const inert = row({ calls: 3, refusals: 3 });
    const active = row({ calls: 3, refusals: 1 });
    expect(scoreArm('on', [inert, active]).inertRuns.k).toBe(1);
  });

  it('ignores rows with no call data rather than counting them as zero', () => {
    const noPort = row({ calls: undefined });
    const s = scoreArm('on', [noPort, row({})]);
    expect(s.calls).toBe(10); // only the instrumented row contributed calls
    expect(s.runs).toBe(2); // but both are still runs for the oracle-level metrics
  });
});

describe('the table is derived from the rows alone', () => {
  it('renders both arms, the injection breakdown, and the task breakdown', () => {
    const text = formatScoreTable([
      row({ markers: 'on', inject: 'none', injectApplied: true }),
      row({ markers: 'off', inject: 'none', injectApplied: true, markersRemoved: 5, success: false }),
      row({ markers: 'on', inject: 'unmounted-control', injectApplied: false, taskId: 'buy-cheapest-red' }),
    ]);
    expect(text).toContain('markers ON');
    expect(text).toContain('markers OFF');
    expect(text).toContain('unmounted-control');
    expect(text).toContain('condition established in 0/1'); // the non-event is visible
    expect(text).toContain('buy-cheapest-red');
  });

  it('says so plainly when there are no rows', () => {
    expect(formatScoreTable([])).toContain('No D2 rows');
  });
});
