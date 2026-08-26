/**
 * THE SCENARIO LOCK.
 *
 * A benchmark result is only reproducible if the SCENARIO is. This module emits
 * one file that pins every input a run depends on — the tasks and their oracles,
 * the scale points, which modality each task is defined for, the generated app
 * fixtures, and the mutation corpus — each with a content hash, plus one hash
 * over the whole thing. Same manifest hash, same scenario, byte for byte.
 *
 * Three commitments:
 *
 *   NO TIMESTAMPS, NO PATHS, NO ENVIRONMENT. The manifest is a pure function of
 *   the repository. `npm run bench:verify-manifest` regenerates it and compares
 *   bytes; a difference is a real change to the scenario, never a clock.
 *
 *   FIXTURES ARE HASHED, NOT DESCRIBED. `makeCatalog(N)` is deterministic, so
 *   each scale point carries the hash of the catalog it produces. A generator
 *   edit that silently changes what N=500 means breaks the hash.
 *
 *   THE ORACLES ARE PINNED BY SOURCE. Task rows carry a one-line description of
 *   what each oracle checks, and the manifest hashes the SOURCE FILES that
 *   define them — hashing the compiled function text would make the lock depend
 *   on the transpiler, which is not part of the scenario.
 *
 * Two files are written: `MANIFEST.json` (the working lock, real names) and
 * `MANIFEST.anon.json` (the same content with the library, ecosystem and author
 * names substituted — the copy a double-blind submission can carry).
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { TASKS } from './tasks.js';
import { MODALITIES } from './run.js';
import { makeCatalog } from './scale-catalog.js';
import { SCALE_SIZES } from './scale.js';
import { ABLATION_SEEDS } from './config.js';
import { CAPABILITY_POINTS, REAL_PAGE_COUNT, capabilityApp } from './capability-app.js';
import {
  COST_MODALITIES,
  CAPABILITY_VARIANT,
  DISTRACTOR_POINTS,
  MODE_A,
  ONE_JOURNEY_TOOL,
} from './representation-cost.js';
import { TOKENIZER_MODEL } from './tokenizer.js';
import { corpusShape, mutationCorpus } from './drift/mutations.js';
import { INJECTIONS } from './ablation/inject.js';
import { MARKER_FIELDS, MARKER_VALUES } from './ablation/markers.js';
import { dressShopGraph } from '../src/agent-layer/graph.js';
import { anonymizeText } from './anonymize.js';

/** Repository root of the demo app (dress-shop/). */
const APP_ROOT = fileURLToPath(new URL('../', import.meta.url));
export const MANIFEST_PATH = join(APP_ROOT, 'bench', 'MANIFEST.json');
export const ANON_MANIFEST_PATH = join(APP_ROOT, 'bench', 'MANIFEST.anon.json');

/**
 * Scale points, split honestly.
 *
 * `frozen` is what bench/results/scale.jsonl actually contains — the H9 numbers
 * already measured and paid for. `planned` is the grid the next study asks for.
 * They differ (200 vs 100/250), and writing one list would have quietly claimed
 * results at sizes nobody ran. Fixtures are hashed for the UNION, so either grid
 * is reproducible from this file.
 */
export const FROZEN_SCALE_POINTS: readonly number[] = [...SCALE_SIZES];
export const PLANNED_SCALE_POINTS: readonly number[] = [10, 50, 100, 250, 500];

/** The source files whose bytes ARE the scenario. */
const PINNED_SOURCES = [
  'bench/tasks.ts',
  'bench/scale-catalog.ts',
  'bench/capability-app.ts',
  'bench/modalities/flat-surface.ts',
  // The flat baselines' RESULT channel is as much of the scenario as their tool
  // list is: what a refusal looks like to the model is the thing under study.
  'bench/modalities/flat-catalog.ts',
  'bench/drift/mutations.ts',
  'bench/drift/probe.ts',
  'bench/drift/checkers.ts',
  'bench/ablation/markers.ts',
  'bench/ablation/strip.ts',
  'bench/ablation/inject.ts',
  'src/agent-layer/graph.ts',
  'src/agent-layer/connect.ts',
  'src/app/data.ts',
  'src/app/shop.ts',
] as const;

export function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/** Stable JSON: object keys sorted at every depth, so a hash cannot depend on insertion order. */
export function canonicalJson(value: unknown): string {
  const walk = (input: unknown): unknown => {
    if (Array.isArray(input)) return input.map(walk);
    if (input === null || typeof input !== 'object') return input;
    const entries = Object.entries(input as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1));
    return Object.fromEntries(entries.map(([k, v]) => [k, walk(v)]));
  };
  return JSON.stringify(walk(value), null, 2);
}

export interface Manifest {
  readonly schema: string;
  readonly generator: string;
  readonly determinism: Record<string, string>;
  readonly modalities: ReadonlyArray<{ id: string; label: string }>;
  readonly tasks: ReadonlyArray<{
    id: string;
    instruction: string;
    oracle: string;
    reads: string;
    crossesConfirmGate: boolean;
    staged: boolean;
    seededSetup: boolean;
    modalities: readonly string[];
    scalePoints: { frozen: readonly number[]; planned: readonly number[] } | null;
  }>;
  readonly scale: {
    frozen: { points: readonly number[]; task: string; resultsFile: string };
    planned: { points: readonly number[]; note: string };
  };
  readonly seeds: { pilot: readonly number[]; scale: readonly number[]; ablation: readonly number[]; meaning: string };
  readonly fixtures: {
    catalogGenerator: string;
    catalogs: Record<string, { n: number; sha256: string }>;
    graphSpecSha256: string;
    capabilityGenerator: string;
    capabilityApps: Record<string, { nCap: number; pages: number; actions: number; journeys: number; sha256: string }>;
  };
  readonly representationCost: {
    unit: string;
    tokenizerModel: string;
    modalities: readonly string[];
    sensitivityVariant: { id: string; isolates: string };
    servingModes: Record<string, string>;
    axes: Record<string, { grows: string; points: readonly number[]; resultsFile: string }>;
    comparability: string;
  };
  readonly ablation: {
    modes: readonly string[];
    injections: readonly string[];
    markerFields: readonly string[];
    markerValues: readonly string[];
  };
  readonly mutationCorpus: {
    size: number;
    byClass: Record<string, number>;
    ids: readonly string[];
    sha256: string;
  };
  readonly sources: Record<string, string>;
  readonly contentHash: string;
}

/** The task the scale study holds fixed (bench/scale.ts). */
const SCALE_TASK = 'open-emerald';

export function buildManifest(): Manifest {
  const sizes = [...new Set([...FROZEN_SCALE_POINTS, ...PLANNED_SCALE_POINTS])].sort((a, b) => a - b);
  const corpus = mutationCorpus();

  const body = {
    schema: 'dress-shop-bench-manifest/1',
    generator: 'bench/manifest.ts',
    determinism: {
      rng: 'none — every fixture is a pure function of its size',
      clock: 'not read; the manifest carries no timestamp',
      verify: 'npm run bench:verify-manifest regenerates and compares bytes',
    },
    modalities: Object.values(MODALITIES).map((m) => ({ id: m.id, label: m.label })),
    tasks: TASKS.map((task) => ({
      id: task.id,
      instruction: task.instruction,
      oracle: task.oracleDescription,
      reads: task.modalities.length === 1 ? 'app state + session-held evidence' : 'app state only',
      crossesConfirmGate: task.crossesConfirmGate,
      staged: task.stage !== undefined,
      seededSetup: task.setup !== undefined,
      modalities: [...task.modalities],
      scalePoints:
        task.id === SCALE_TASK
          ? { frozen: [...FROZEN_SCALE_POINTS], planned: [...PLANNED_SCALE_POINTS] }
          : null,
    })),
    scale: {
      frozen: {
        points: [...FROZEN_SCALE_POINTS],
        task: SCALE_TASK,
        resultsFile: 'bench/results/scale.jsonl',
      },
      planned: {
        points: [...PLANNED_SCALE_POINTS],
        note: 'not yet run; fixtures for these sizes are hashed below so the grid is reproducible',
      },
    },
    seeds: {
      pilot: [1],
      scale: [1],
      ablation: [...ABLATION_SEEDS],
      meaning:
        'a repetition index, not an RNG seed — the model API is not seedable, so repeats are independent samples. ' +
        'The frozen pilot and scale results are single-sample; D2 repeats each cell five times because every D2 ' +
        'headline number is a proportion, and a proportion from one run has an interval spanning most of [0,1].',
    },
    fixtures: {
      catalogGenerator: 'bench/scale-catalog.ts makeCatalog(n)',
      catalogs: Object.fromEntries(
        sizes.map((n) => [String(n), { n, sha256: sha256(canonicalJson(makeCatalog(n))) }]),
      ),
      graphSpecSha256: sha256(canonicalJson(dressShopGraph().spec)),
      capabilityGenerator: `bench/capability-app.ts capabilityApp(nCap) — the real ${REAL_PAGE_COUNT}-page app plus generated pages`,
      capabilityApps: Object.fromEntries(
        CAPABILITY_POINTS.map((nCap) => {
          const app = capabilityApp(nCap);
          return [
            String(nCap),
            {
              nCap,
              pages: nCap,
              actions: app.actionCount,
              journeys: app.journeyCount,
              sha256: sha256(canonicalJson(app.declaration)),
            },
          ];
        }),
      ),
    },
    representationCost: {
      unit: "one turn's surface at the catalog cursor: what the model would be sent, before it acts",
      tokenizerModel: TOKENIZER_MODEL,
      modalities: [...COST_MODALITIES],
      sensitivityVariant: {
        id: CAPABILITY_VARIANT,
        isolates:
          'how much of the capability slope is the capability itself versus the modelling choice to declare ' +
          'one journey per generated page (Mode B serves one tool per journey)',
      },
      // ONE LIBRARY, THREE SHIPPED SERVING CHOICES, all measured — because "what
      // hcifootprint costs per turn" has more than one answer and pinning only
      // the eager one would let a slope read as a property of the library.
      servingModes: {
        hcifootprint:
          'Mode B (serveToAgent): one tool per DECLARED journey plus four fixed generics, byte-stable for the ' +
          "life of the conversation — prompt-cache safe, plain-MCP serveable, and carrying every journey the app " +
          'declares no matter where the cursor stands. This is what the demo ships.',
        [ONE_JOURNEY_TOOL]:
          "Mode B with the library's journeyTools: 'single' option: ONE generic journey tool taking a journey id, " +
          'plus the same four generics and the same result channel. Everything Mode B buys, with a tool array that ' +
          'no longer depends on how many journeys the app declares. Tool-SELECTION quality under one generic tool ' +
          'is unmeasured on this axis — it counts bytes, never behaviour.',
        [MODE_A]:
          'Mode A (session.toMCPTools): one tool per edge available AT THE CURSOR, regenerated every call and ' +
          "collapsing to an open journey's fireable steps. Position-sized, and it pays a tool-set change per turn " +
          '(cache bust + a host that supports tools/list_changed).',
      },
      axes: {
        distractor: {
          grows: 'records — catalog size, with pages, actions and task held fixed',
          points: [...DISTRACTOR_POINTS],
          resultsFile: 'bench/results/representation-cost.jsonl',
        },
        capability: {
          grows: 'pages and action groups — each generated page carries 2-4 guarded actions; catalog and task held fixed',
          points: [...CAPABILITY_POINTS],
          resultsFile: 'bench/results/capability-scale.jsonl',
        },
      },
      comparability:
        'Slopes compare WITHIN an axis (same app, same cursor, all modalities). Absolute values do NOT compare ' +
        'ACROSS axes: the DOM and AX columns come from different renderers on the two axes.',
    },
    ablation: {
      modes: ['on', 'off'],
      injections: [...INJECTIONS],
      markerFields: MARKER_FIELDS.map((m) => m.field).sort(),
      markerValues: MARKER_VALUES.map((m) => `${m.field}=${m.value}`).sort(),
    },
    mutationCorpus: {
      size: corpus.length,
      byClass: corpusShape(),
      ids: corpus.map((m) => m.id),
      sha256: sha256(canonicalJson(corpus.map((m) => ({ id: m.id, class: m.class, target: m.target })))),
    },
    sources: Object.fromEntries(
      PINNED_SOURCES.map((relative) => [relative, sha256(readFileSync(join(APP_ROOT, relative), 'utf8'))]),
    ),
  };

  return { ...body, contentHash: sha256(canonicalJson(body)) };
}

/** The exact bytes written to disk. */
export function manifestBytes(manifest: Manifest = buildManifest()): string {
  return `${canonicalJson(manifest)}\n`;
}

export function writeManifest(): { path: string; anonPath: string; hash: string } {
  const manifest = buildManifest();
  const bytes = manifestBytes(manifest);
  writeFileSync(MANIFEST_PATH, bytes, 'utf8');
  writeFileSync(ANON_MANIFEST_PATH, anonymizeText(bytes), 'utf8');
  return { path: MANIFEST_PATH, anonPath: ANON_MANIFEST_PATH, hash: manifest.contentHash };
}

function main(): void {
  const { path, anonPath, hash } = writeManifest();
  const manifest = buildManifest();
  console.log(`\n  scenario lock written`);
  console.log(`    ${path}`);
  console.log(`    ${anonPath}  (double-blind copy)`);
  console.log(`\n  contentHash  ${hash}`);
  console.log(
    `  ${manifest.tasks.length} tasks · ${manifest.modalities.length} modalities · ` +
      `scale frozen ${FROZEN_SCALE_POINTS.join('/')} · planned ${PLANNED_SCALE_POINTS.join('/')} · ` +
      `${manifest.mutationCorpus.size} mutants\n`,
  );
}

const invokedDirectly = process.argv[1] && import.meta.url === `file://${process.argv[1]}`;
if (invokedDirectly) main();
