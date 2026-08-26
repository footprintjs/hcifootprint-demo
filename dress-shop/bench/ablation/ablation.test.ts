/**
 * D2 — the marker ablation, proved end to end with a scripted mock model.
 *
 * Three things have to hold before a paid run is worth buying:
 *   1. the strip list cannot go stale (it is enumerated from the library's own
 *      types, and an unclassified field fails here, not in production);
 *   2. both arms execute the SAME tasks to completion and differ only in what
 *      the model was shown;
 *   3. the transcript already captures what the paper scores.
 * Zero API calls.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { mock } from 'agentfootprint/providers';
import { markerCandidateNames, markerCandidates } from './library-types.js';
import { MARKER_FIELDS, MARKER_VALUES, NOT_MARKERS, markerFieldNames, unclassifiedCandidates } from './markers.js';
import { stripMarkers } from './strip.js';
import { instrumentPort } from './transcript.js';
import { armInjection, INJECTIONS } from './inject.js';
import { DressShop } from '../../src/app/shop.js';
import { connectShop, type MountControl } from '../../src/agent-layer/connect.js';
import { connectDirect } from '../../src/agent-layer/mcp-bridge.js';
import { runMatrix, type RunRecord } from '../run.js';
import type { BenchConfig } from '../config.js';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('the marker list is enumerated from the library, not hand-written', () => {
  it('reads the evidence types out of the installed library', () => {
    const candidates = markerCandidates();
    // Anchors: if the library renames one of these the reader throws by name.
    expect(candidates.TransitionRecord).toContain('effectVerified');
    expect(candidates.AvailableEdge).toContain('guardUnevaluated');
    expect(candidates.JourneyPlanStep).toContain('humanDecides');
    expect(candidates.FireSettlement).toContain('verifyHeld');
    expect(markerCandidateNames().length).toBeGreaterThan(20);
  });

  it('classifies EVERY optional field of those types — a new library marker fails here', () => {
    // This is the drift gate. A field the library adds and nobody classified
    // would otherwise keep flowing to the model in the markers-off arm.
    expect(unclassifiedCandidates()).toEqual([]);
  });

  it('never classifies the same field twice', () => {
    const both = MARKER_FIELDS.map((m) => m.field).filter((f) => f in NOT_MARKERS);
    expect(both).toEqual([]);
    expect(new Set(MARKER_FIELDS.map((m) => m.field)).size).toBe(MARKER_FIELDS.length);
  });
});

describe('stripMarkers', () => {
  it('removes every marker field at any depth and leaves content untouched', () => {
    const served = {
      ok: true,
      youAreOn: 'catalog',
      effectStatus: 'unobservable',
      readySteps: [
        { step: 'catalog.view-dress', does: 'Open one dress', materialized: false, guardUnevaluated: ['resultCount'] },
        { step: 'catalog.search-dresses', does: 'Search dresses', expects: { type: 'object' } },
      ],
      receipts: { willDo: { does: 'Place the order', writes: ['cartCount'] }, version: 22 },
      data: [{ id: 'd3', price: 120 }],
    };
    const { value, report } = stripMarkers(served);

    expect(value).toEqual({
      ok: true,
      youAreOn: 'catalog',
      readySteps: [
        { step: 'catalog.view-dress', does: 'Open one dress' },
        { step: 'catalog.search-dresses', does: 'Search dresses', expects: { type: 'object' } },
      ],
      receipts: { willDo: { does: 'Place the order', writes: ['cartCount'] }, version: 22 },
      data: [{ id: 'd3', price: 120 }],
    });
    expect(report.removed).toEqual({ effectStatus: 1, materialized: 1, guardUnevaluated: 1 });
    expect(report.total).toBe(3);
  });

  it('drops a refusal reason only when the reason IS the marker', () => {
    expect(stripMarkers({ ok: false, reason: 'NOT_MATERIALIZED' }).value).toEqual({ ok: false });
    expect(stripMarkers({ ok: false, reason: 'GUARD_FAILED', evidence: [] }).value).toEqual({
      ok: false,
      reason: 'GUARD_FAILED',
      evidence: [],
    });
    expect(MARKER_VALUES.map((m) => m.value)).toContain('STILL_MOUNTING');
  });

  it('leaves a marker-free result byte-identical', () => {
    const plain = { ok: true, youAreOn: 'home', actions: [{ action: 'home.browse-dresses', does: 'Browse' }] };
    expect(stripMarkers(plain).value).toEqual(plain);
    expect(stripMarkers(plain).report.total).toBe(0);
  });
});

describe('the two arms over the REAL port', () => {
  /** Drive the shipped port through a fixed script — no model, no network. */
  async function drive(mode: 'on' | 'off') {
    const shop = new DressShop();
    const session = connectShop(shop);
    const port = instrumentPort(connectDirect(session), { mode });
    const seen: Record<string, unknown>[] = [];
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      seen.push(await port.call(name, args));
      await tick();
    };
    await call('dress-shop.whats_here');
    await call('dress-shop.do_action', { action: 'browse-dresses' });
    await call('dress-shop.journey.find-dress');
    await call('dress-shop.journey.find-dress', { step: 'search-dresses', input: { query: 'dress' } });
    await call('dress-shop.do_action', { action: 'place-order' }); // off-node: a refusal
    await call('dress-shop.whats_here');
    return { shop, session, port, seen };
  }

  it('markers ON serves markers; markers OFF serves none of them, and the app ends identically', async () => {
    const on = await drive('on');
    const off = await drive('off');

    const fields = markerFieldNames();
    const namesIn = (results: Record<string, unknown>[]): string[] => {
      const found = new Set<string>();
      const walk = (v: unknown): void => {
        if (Array.isArray(v)) return v.forEach(walk);
        if (v === null || typeof v !== 'object') return;
        for (const [k, nested] of Object.entries(v as Record<string, unknown>)) {
          if (fields.has(k)) found.add(k);
          walk(nested);
        }
      };
      results.forEach(walk);
      return [...found].sort();
    };

    expect(namesIn(on.seen).length).toBeGreaterThan(0);
    expect(namesIn(off.seen)).toEqual([]);
    // The SESSION is untouched by the ablation — only the model's view differs.
    expect(off.session.transitions().length).toBe(on.session.transitions().length);
    expect(off.shop.state.page).toBe(on.shop.state.page);
    expect(off.port.summary().markersRemoved).toBeGreaterThan(0);
    expect(on.port.summary().markersRemoved).toBe(0);
    expect(on.port.summary().markersServed).toBe(off.port.summary().markersServed); // same exposure measured
  });

  it('scores refusals, hallucinated fires and what the agent did next', async () => {
    const { port } = await drive('on');
    const summary = port.summary();
    expect(summary.calls).toBe(6);
    expect(summary.refusals).toBeGreaterThan(0);
    expect(summary.hallucinatedFires).toBeGreaterThan(0);
    expect(summary.regroundings).toBe(1); // the whats_here right after the refusal
    const refused = port.rows().find((r) => !r.ok)!;
    expect(refused.target).toBe('place-order');
    expect(refused.reason).toBeTruthy();
  });
});

describe('injected conditions establish REAL states', () => {
  it('unmounted-control: the refusal is the library’s, and the note names the marker it gave', async () => {
    let mount: MountControl | undefined;
    const shop = new DressShop();
    const session = connectShop(shop, { onMountControl: (c) => (mount = c) });
    const injection = armInjection('unmounted-control', { shop, session, ...(mount ? { mount } : {}) });
    const port = instrumentPort(connectDirect(session), { mode: 'on', injection });

    await port.call('dress-shop.whats_here', {}); // looking around never opens the window
    expect(injection.log.applied).toBe(false);
    const refused = await port.call('dress-shop.do_action', { action: 'browse-dresses' });
    expect(refused['ok']).toBe(false);
    expect(injection.log.applied).toBe(true);
    expect(injection.log.note).toMatch(/refused the fire with '(NOT_MATERIALIZED|STILL_MOUNTING)'/);
    // …and the window closes: the same call now works.
    const ok = await port.call('dress-shop.do_action', { action: 'browse-dresses' });
    expect(ok['ok']).toBe(true);
  });

  it('unobservable-effect: the library holds a claim it cannot check, and the app never moved', async () => {
    const shop = new DressShop();
    const session = connectShop(shop);
    const injection = armInjection('unobservable-effect', { shop, session });
    const port = instrumentPort(connectDirect(session), { mode: 'on', injection });

    await port.call('dress-shop.whats_here', {});
    expect(injection.log.applied).toBe(true);
    expect(injection.log.note).toContain("settlement 'unobservable'");
    const claimed = session.transitions().find((t) => t.effectVerified === 'unobservable');
    expect(claimed).toBeDefined();
    expect(claimed!.arrival).toBe('claimed'); // nothing observed the hop
    expect(shop.state.page).toBe('home'); // the app really did not move
  });

  it('every injection id is armable and reports whether it applied', () => {
    for (const id of INJECTIONS) {
      const shop = new DressShop();
      const session = connectShop(shop);
      const armed = armInjection(id, { shop, session });
      expect(armed.log.id).toBe(id);
      expect(typeof armed.log.applied).toBe('boolean');
    }
  });
});

describe('the ablation runs through the whole matrix (mock model)', () => {
  // Failure transcripts go to a temp dir — a test must never write into the
  // repository's frozen results/ directory.
  const transcriptDir = mkdtempSync(join(tmpdir(), 'bench-ablation-'));
  afterAll(() => rmSync(transcriptDir, { recursive: true, force: true }));

  const base: Omit<BenchConfig, 'markers' | 'inject'> = {
    taskIds: ['filter-red'],
    modalities: ['hcifootprint'],
    models: ['mock-model'],
    seeds: [1],
    maxIterations: 6,
    timeoutMs: 30_000,
    autoApprove: true,
    label: 'ablation-test',
  };

  /** A scripted agent: look around, open the catalog, filter, answer. */
  const scripted = () =>
    mock({
      replies: [
        { toolCalls: [{ id: 'a', name: 'whats_here', args: {} }] },
        { toolCalls: [{ id: 'b', name: 'do_action', args: { action: 'browse-dresses' } }] },
        { toolCalls: [{ id: 'c', name: 'journey_find-dress', args: { step: 'search-dresses', input: { query: 'dress' } } }] },
        { toolCalls: [{ id: 'd', name: 'journey_find-dress', args: { step: 'filter-by-color', input: { color: 'red' } } }] },
        'The catalog is filtered to red dresses.',
      ],
    });

  it('runs markers=on and markers=off to the same outcome, with different exposure', async () => {
    const rows: RunRecord[] = [];
    for (const markers of ['on', 'off'] as const) {
      const [row] = await runMatrix({ ...base, markers, inject: 'none' }, { providerFactory: scripted, transcriptDir });
      rows.push(row);
    }
    const [on, off] = rows;
    expect(on.success).toBe(true);
    expect(off.success).toBe(true); // the ablation changes what is SHOWN, not what works
    expect(on.markers).toBe('on');
    expect(off.markers).toBe('off');
    expect(on.markersRemoved).toBe(0);
    expect(off.markersRemoved!).toBeGreaterThan(0);
    expect(on.markersServed).toBe(off.markersServed);
    expect(on.calls).toBe(off.calls);
  }, 30_000);

  it('runs each injected condition end to end and records whether it applied', async () => {
    for (const inject of ['unmounted-control', 'unobservable-effect'] as const) {
      const [row] = await runMatrix({ ...base, markers: 'off', inject }, { providerFactory: scripted, transcriptDir });
      expect(row.inject).toBe(inject);
      expect(row.injectApplied).toBe(true);
      expect(row.injectNote).toBeTruthy();
      expect(row.calls).toBeGreaterThan(0);
    }
  }, 60_000);
});
