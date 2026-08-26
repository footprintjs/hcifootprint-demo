/**
 * The scenario lock, tested as a lock.
 *
 * What matters is not that the manifest exists but that it CANNOT drift from the
 * repository without saying so: same repo → same bytes → same hash; a changed
 * fixture, task or corpus → a changed hash; and the committed file still matches
 * what the code generates today.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ANON_MANIFEST_PATH,
  FROZEN_SCALE_POINTS,
  MANIFEST_PATH,
  PLANNED_SCALE_POINTS,
  buildManifest,
  canonicalJson,
  manifestBytes,
  sha256,
} from './manifest.js';
import { verifyManifest } from './verify-manifest.js';
import { blindedTermsIn } from './anonymize.js';
import { makeCatalog } from './scale-catalog.js';
import { TASKS } from './tasks.js';
import { RESULTS_DIR } from './config.js';
import { mutationCorpus } from './drift/mutations.js';
import { CAPABILITY_POINTS, capabilityApp } from './capability-app.js';
import { CAPABILITY_VARIANT, COST_MODALITIES, MODE_A } from './representation-cost.js';
import { TOKENIZER_MODEL } from './tokenizer.js';

describe('the manifest is deterministic', () => {
  it('generates identical bytes twice — no clock, no path, no environment', () => {
    expect(manifestBytes()).toBe(manifestBytes());
    expect(buildManifest().contentHash).toBe(buildManifest().contentHash);
  });

  it('carries no timestamp or absolute path', () => {
    const text = manifestBytes();
    expect(text).not.toMatch(/\d{4}-\d{2}-\d{2}T/); // no ISO timestamp
    expect(text).not.toContain('/Users/'); // no machine-local path
  });

  it('hashes the body, so an edited hash cannot pass', () => {
    const manifest = buildManifest();
    const { contentHash, ...body } = manifest;
    expect(sha256(canonicalJson(body))).toBe(contentHash);
    const tampered = { ...body, seeds: { values: [7], meaning: 'tampered' } };
    expect(sha256(canonicalJson(tampered))).not.toBe(contentHash);
  });

  it('the committed manifest still describes this repository', () => {
    const result = verifyManifest();
    expect(result.problems).toEqual([]);
    expect(result.ok).toBe(true);
  });
});

describe('the fixtures are pinned by content', () => {
  it('hashes every scale point of both grids, frozen and planned', () => {
    const manifest = buildManifest();
    for (const n of [...FROZEN_SCALE_POINTS, ...PLANNED_SCALE_POINTS]) {
      const row = manifest.fixtures.catalogs[String(n)];
      expect(row, `no fixture hash for N=${n}`).toBeDefined();
      expect(row.sha256).toBe(sha256(canonicalJson(makeCatalog(n))));
    }
  });

  it('a different catalog size is a different hash (the generator is really pinned)', () => {
    expect(sha256(canonicalJson(makeCatalog(50)))).not.toBe(sha256(canonicalJson(makeCatalog(100))));
    expect(sha256(canonicalJson(makeCatalog(500)))).toBe(sha256(canonicalJson(makeCatalog(500))));
  });

  it('the frozen scale points are exactly the sizes the frozen results file contains', () => {
    // The manifest must not claim results at sizes nobody ran.
    const rows = readFileSync(join(RESULTS_DIR, 'scale.jsonl'), 'utf8')
      .split('\n')
      .filter((line) => line.trim())
      .map((line) => JSON.parse(line) as { size: number });
    expect([...new Set(rows.map((r) => r.size))].sort((a, b) => a - b)).toEqual([...FROZEN_SCALE_POINTS]);
  });
});

describe('the manifest describes the whole corpus', () => {
  const manifest = buildManifest();

  it('lists every task with its oracle, its modalities and whether it is staged', () => {
    expect(manifest.tasks.map((t) => t.id)).toEqual(TASKS.map((t) => t.id));
    for (const row of manifest.tasks) {
      expect(row.oracle.length).toBeGreaterThan(20); // a real sentence, not a placeholder
      expect(row.modalities.length).toBeGreaterThan(0);
    }
  });

  it('restricts the two honesty tasks to the modality whose session holds the evidence', () => {
    const gap = manifest.tasks.find((t) => t.id === 'gift-note-gap')!;
    const ambiguity = manifest.tasks.find((t) => t.id === 'ambiguous-attribution')!;
    expect(gap.modalities).toEqual(['hcifootprint']);
    expect(ambiguity.modalities).toEqual(['hcifootprint']);
    expect(ambiguity.staged).toBe(true); // the world event happens before the agent's turn
    expect(gap.staged).toBe(false);
  });

  it('lists every mutation id and the ablation surface', () => {
    expect(manifest.mutationCorpus.size).toBe(mutationCorpus().length);
    expect(manifest.mutationCorpus.ids).toEqual(mutationCorpus().map((m) => m.id));
    expect(manifest.ablation.modes).toEqual(['on', 'off']);
    expect(manifest.ablation.markerFields).toContain('guardUnevaluated');
    expect(manifest.ablation.markerValues).toContain('reason=STILL_MOUNTING');
  });

  it('lists all five modalities, including the two flat-catalog baselines', () => {
    const ids = manifest.modalities.map((m) => m.id);
    expect(ids).toContain('hcifootprint');
    expect(ids).toContain('dom-dump');
    expect(ids).toContain('ax-tree');
    expect(ids).toContain('flat-catalog');
    expect(ids).toContain('flat-filtered');
    // Every app-state task is defined for all five; the honesty tasks are not.
    const openEmerald = manifest.tasks.find((t) => t.id === 'open-emerald')!;
    expect(openEmerald.modalities).toEqual(ids);
  });

  it('records the D2 repetition count separately from the single-sample frozen studies', () => {
    expect(manifest.seeds.ablation).toEqual([1, 2, 3, 4, 5]);
    expect(manifest.seeds.pilot).toEqual([1]);
    expect(manifest.seeds.scale).toEqual([1]);
  });

  it('pins the capability axis by the bytes of every generated app', () => {
    for (const nCap of CAPABILITY_POINTS) {
      const row = manifest.fixtures.capabilityApps[String(nCap)];
      expect(row, `no capability fixture for N_cap=${nCap}`).toBeDefined();
      const app = capabilityApp(nCap);
      expect(row.sha256).toBe(sha256(canonicalJson(app.declaration)));
      expect(row.pages).toBe(nCap);
      expect(row.actions).toBe(app.actionCount);
    }
    // The axis really grows the declared surface — otherwise it is not an axis.
    const lo = manifest.fixtures.capabilityApps[String(CAPABILITY_POINTS[0])];
    const hi = manifest.fixtures.capabilityApps[String(CAPABILITY_POINTS[CAPABILITY_POINTS.length - 1])];
    expect(hi.actions).toBeGreaterThan(lo.actions * 3);
  });

  it('states the representation-cost unit, ruler, variant and comparability limit', () => {
    const cost = manifest.representationCost;
    // Derived, not a literal: a modality added to the measurement must reach the
    // manifest, and a count typed by hand only ever catches that it moved.
    expect(cost.modalities).toEqual([...COST_MODALITIES]);
    // Both hcifootprint serving modes are measured — the eager one the demo ships
    // and the position-scoped one the library also exposes (BENCH-FINDINGS §1).
    expect(cost.modalities).toContain(MODE_A);
    expect(cost.tokenizerModel).toBe(TOKENIZER_MODEL);
    expect(cost.sensitivityVariant.id).toBe(CAPABILITY_VARIANT);
    expect(Object.keys(cost.axes).sort()).toEqual(['capability', 'distractor']);
    expect(cost.comparability).toMatch(/do NOT compare/);
  });

  it('the emitted cost rows cover every declared axis point × modality', () => {
    for (const [axis, spec] of Object.entries(manifest.representationCost.axes)) {
      const file = join(MANIFEST_PATH, '..', '..', spec.resultsFile);
      const rows = readFileSync(file, 'utf8')
        .split('\n')
        .filter((l) => l.trim())
        .map((l) => JSON.parse(l) as { n: number; modality: string; axis: string });
      expect([...new Set(rows.map((r) => r.n))].sort((a, b) => a - b)).toEqual([...spec.points]);
      for (const m of manifest.representationCost.modalities) {
        expect(rows.some((r) => r.modality === m), `${axis} is missing ${m}`).toBe(true);
      }
    }
  });

  it('pins the source files that define the scenario', () => {
    for (const [relative, hash] of Object.entries(manifest.sources)) {
      const file = join(MANIFEST_PATH, '..', '..', relative);
      expect(sha256(readFileSync(file, 'utf8')), `stale hash for ${relative}`).toBe(hash);
    }
    expect(Object.keys(manifest.sources)).toContain('bench/tasks.ts');
    expect(Object.keys(manifest.sources)).toContain('src/agent-layer/graph.ts');
  });
});

describe('the double-blind copy', () => {
  it('names neither the library, the ecosystem, nor the author', () => {
    const anon = readFileSync(ANON_MANIFEST_PATH, 'utf8');
    expect(blindedTermsIn(anon)).toEqual([]);
    expect(anon).toContain('action-graph'); // the modality is still identifiable, just not named
  });

  it('is still valid JSON with the same shape', () => {
    const anon = JSON.parse(readFileSync(ANON_MANIFEST_PATH, 'utf8')) as { tasks: unknown[]; mutationCorpus: { size: number } };
    expect(anon.tasks.length).toBe(TASKS.length);
    expect(anon.mutationCorpus.size).toBe(mutationCorpus().length);
  });
});
