/**
 * D3, tested where it can lie.
 *
 * A mutation study is only worth its table if three things hold, and each is a
 * test here rather than an assurance in a paragraph:
 *
 *   1. EVERY MUTANT REALLY MUTATES. A mutant the app survives identically — no
 *      change in what it did, no change in what the library said about it — is a
 *      bug in the corpus, because no checker could ever have caught it and
 *      counting it as a miss would slander the checkers.
 *   2. THE STUDY IS DETERMINISTIC. Same input, same observation, or the recall
 *      numbers are noise.
 *   3. THE TABLE COMES FROM THE FILE. The scorer is exercised on records it is
 *      handed, so the paper's numbers can be re-derived from raw jsonl alone.
 *
 * Plus the one the paper leads with: the blind spot is real and is not quietly
 * patched by a checker that was never designed to see it.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MUTATION_CLASSES, corpusShape, mutationCorpus } from './mutations.js';
import { behaviourFingerprint, interfaceFingerprint, probe } from './probe.js';
import { runCheckers, CHECKERS } from './checkers.js';
import { runDriftStudy, CLEAN_REPETITIONS, type DriftRecord } from './run-drift.js';
import { formatDriftTable, readDriftRecords, summarise } from './drift-report.js';
import { RESULTS_DIR } from '../config.js';

describe('the corpus', () => {
  const corpus = mutationCorpus();

  it('is generated from the shipped declaration and covers every class', () => {
    expect(corpus.length).toBeGreaterThan(30);
    const shape = corpusShape();
    for (const mutationClass of MUTATION_CLASSES) {
      expect(shape[mutationClass], `no mutants in class ${mutationClass}`).toBeGreaterThan(0);
    }
    expect(Object.values(shape).reduce((a, b) => a + b, 0)).toBe(corpus.length);
  });

  it('has unique ids and is stable across calls', () => {
    expect(new Set(corpus.map((m) => m.id)).size).toBe(corpus.length);
    expect(mutationCorpus().map((m) => m.id)).toEqual(corpus.map((m) => m.id));
  });

  it('never mutates the shipped declaration in place', async () => {
    const before = JSON.stringify((await import('../../src/agent-layer/graph.js')).DRESS_SHOP_DECLARATION);
    mutationCorpus();
    const after = JSON.stringify((await import('../../src/agent-layer/graph.js')).DRESS_SHOP_DECLARATION);
    expect(after).toBe(before);
  });

  it('includes the case the library is expected to MISS', () => {
    const blindSpot = corpus.filter((m) => m.class === 'effect-wrong-value');
    expect(blindSpot.length).toBeGreaterThan(0);
    expect(blindSpot.every((m) => m.expectedCatch === 'none')).toBe(true);
  });
});

describe('the probe', () => {
  it('walks the clean app end to end with nothing refused', async () => {
    const clean = await probe();
    expect(clean.steps.length).toBe(10);
    expect(clean.steps.filter((s) => !s.ok)).toEqual([]);
    expect(clean.appState.lastOrderId).toBe('ord-1');
    expect(clean.appState.orderStatusMessage).toContain('ord-1');
  });

  it('is deterministic — the same input yields the same observation', async () => {
    const a = await probe();
    const b = await probe();
    expect(behaviourFingerprint(a)).toBe(behaviourFingerprint(b));
    expect(interfaceFingerprint(a)).toBe(interfaceFingerprint(b));

    const mutation = mutationCorpus().find((m) => m.id === 'handler-removed/product.add-to-cart')!;
    const m1 = await probe(mutation);
    const m2 = await probe(mutation);
    expect(behaviourFingerprint(m1)).toBe(behaviourFingerprint(m2));
    expect(interfaceFingerprint(m1)).toBe(interfaceFingerprint(m2));
  });

  it('raises no checker on the clean app — the false-positive floor', async () => {
    const verdicts = runCheckers(await probe());
    for (const checker of CHECKERS) {
      expect(verdicts[checker].fired, `${checker} fired on the clean app: ${verdicts[checker].signals.join(', ')}`).toBe(
        false,
      );
    }
  });
});

describe('every mutant really mutates (the corpus-bug gate)', () => {
  it('changes what the app did, or what the library said about it, or both', async () => {
    const clean = await probe();
    const cleanBehaviour = behaviourFingerprint(clean);
    const cleanInterface = interfaceFingerprint(clean);

    const indistinguishable: string[] = [];
    for (const mutation of mutationCorpus()) {
      const observation = await probe(mutation);
      const moved =
        behaviourFingerprint(observation) !== cleanBehaviour || interfaceFingerprint(observation) !== cleanInterface;
      if (!moved) indistinguishable.push(mutation.id);
    }
    expect(indistinguishable).toEqual([]);
  }, 60_000);
});

describe('the whole study, and the table it produces', () => {
  let records: DriftRecord[];

  it('runs clean repetitions plus every mutant', async () => {
    records = await runDriftStudy();
    expect(records.filter((r) => r.kind === 'clean').length).toBe(CLEAN_REPETITIONS);
    expect(records.filter((r) => r.kind === 'mutant').length).toBe(mutationCorpus().length);
  }, 60_000);

  it('measures a zero false-positive rate and zero non-determinism on the clean app', () => {
    const summary = summarise(records);
    expect(summary.falsePositiveRate).toBe(0);
    expect(summary.nonDeterministicCleanRuns).toBe(0);
    expect(summary.indistinguishableMutants).toEqual([]);
  });

  it('reports the blind spot honestly: no static or effect check sees a wrong VALUE', () => {
    const wrongValue = records.filter((r) => r.mutationClass === 'effect-wrong-value');
    expect(wrongValue.length).toBeGreaterThan(0);
    // The declared keys DO move, so the effect check is satisfied, and the graph
    // is unchanged, so the static check has nothing to look at. Anything caught
    // here is caught downstream (a later guard closing), never by reading values.
    expect(wrongValue.every((r) => !r.fired.harness)).toBe(true);
    expect(wrongValue.every((r) => !r.fired.lint)).toBe(true);
    expect(wrongValue.some((r) => !r.caught)).toBe(true);
  });

  it('each class is caught by the checker its shape belongs to', () => {
    const byClass = (name: string) => records.filter((r) => r.mutationClass === name);
    // A guard key nothing produces is provable from the graph alone.
    expect(byClass('guard-key-changed').every((r) => r.fired.lint)).toBe(true);
    // A wrong CONSTANT is still satisfiable, so no static check can prove it — it
    // takes a run.
    expect(byClass('guard-value-changed').every((r) => !r.fired.lint)).toBe(true);
    expect(byClass('guard-value-changed').every((r) => r.fired.markers)).toBe(true);
    // A declared write the handler never makes is exactly effectVerified's job.
    expect(byClass('effect-write-missing').every((r) => r.fired.harness)).toBe(true);
    // An unwired control and an unrendered page only exist at runtime.
    expect(byClass('handler-removed').every((r) => r.fired.markers && !r.fired.lint)).toBe(true);
    expect(byClass('page-removed').every((r) => r.fired.markers)).toBe(true);
  });

  it('the table is re-derived from records alone, and the arithmetic checks out', () => {
    const summary = summarise(records);
    expect(summary.caught).toBe(records.filter((r) => r.kind === 'mutant' && r.caught).length);
    expect(summary.overallRecall).toBeCloseTo(summary.caught / summary.mutants, 10);
    expect(summary.overallPrecision).toBe(1); // no clean run fired
    const table = formatDriftTable(summary);
    expect(table).toContain('D3 — drift detection by mutation class');
    for (const mutationClass of MUTATION_CLASSES) expect(table).toContain(mutationClass);
  });

  it('the committed drift.jsonl re-derives the same table', () => {
    const file = join(RESULTS_DIR, 'drift.jsonl');
    if (!existsSync(file)) return; // the file is generated by `npm run bench:drift`
    const fromFile = summarise(readDriftRecords(file));
    const fresh = summarise(records);
    expect(fromFile.mutants).toBe(fresh.mutants);
    expect(fromFile.caught).toBe(fresh.caught);
    expect(fromFile.classes.map((c) => `${c.mutationClass}:${c.caught}/${c.n}`)).toEqual(
      fresh.classes.map((c) => `${c.mutationClass}:${c.caught}/${c.n}`),
    );
  });

  it('the scorer is pure arithmetic over records it is handed', () => {
    const synthetic: DriftRecord[] = [
      row('clean', 'clean#1', null, false, { lint: false, harness: false, markers: false }),
      row('clean', 'clean#2', null, false, { lint: true, harness: false, markers: false }), // one false alarm
      row('mutant', 'm1', 'handler-removed', true, { lint: false, harness: false, markers: true }),
      row('mutant', 'm2', 'handler-removed', true, { lint: false, harness: false, markers: false }), // a miss
    ];
    const summary = summarise(synthetic);
    expect(summary.overallRecall).toBe(0.5);
    expect(summary.falsePositiveRate).toBe(0.5);
    expect(summary.overallPrecision).toBe(0.5); // 1 caught mutant vs 1 clean run that fired
    const lint = summary.checkers.find((c) => c.checker === 'lint')!;
    expect(lint.precision).toBe(0); // fired only on the clean app
    expect(lint.falsePositiveRate).toBe(0.5);
  });
});

/** A synthetic record, for testing the scorer's arithmetic without running anything. */
function row(
  kind: 'clean' | 'mutant',
  id: string,
  mutationClass: string | null,
  changed: boolean,
  fired: Record<'lint' | 'harness' | 'markers', boolean>,
): DriftRecord {
  return {
    kind,
    id,
    mutationClass: mutationClass as DriftRecord['mutationClass'],
    target: null,
    description: 'synthetic',
    expectedCatch: null,
    behaviourChanged: changed,
    interfaceChanged: changed,
    fired,
    signals: { lint: [], harness: [], markers: [] },
    caught: Object.values(fired).some(Boolean),
  };
}
