/**
 * The benchmark matrix + caps. The instrument runs the cross product
 * {task × modality × model × seed}; everything a reviewer needs to reproduce a
 * number is in one object.
 *
 * On "seed": the Anthropic API is not deterministically seedable, so a seed
 * here is a REPETITION INDEX — repeated independent samples of the same cell,
 * not a determinism knob. The pilot uses one; the real study raises it.
 */
import { fileURLToPath } from 'node:url';
import type { MarkerMode } from './ablation/strip.js';
import type { InjectionId } from './ablation/inject.js';

export interface BenchConfig {
  /** Task ids from bench/tasks.ts. */
  readonly taskIds: readonly string[];
  /** Modality ids: 'hcifootprint' | 'dom-dump'. */
  readonly modalities: readonly string[];
  /** Agent-under-test model ids (sent to the provider). */
  readonly models: readonly string[];
  /** Repetition indices. */
  readonly seeds: readonly number[];
  /** ReAct iteration cap — identical for both modalities. */
  readonly maxIterations: number;
  /** Per-run wall-clock cap (ms). A run past this is killed and recorded failed. */
  readonly timeoutMs: number;
  /** Auto-approve confirmation prompts (needed for the confirm-gate task). */
  readonly autoApprove: boolean;
  /** Label for the JSONL output file (bench/results/<label>.jsonl). */
  readonly label: string;
  /**
   * D2 ablation arm. Omitted = 'on' (the shipped interface). 'off' strips the
   * library's honesty markers from every tool result before the model sees it.
   */
  readonly markers?: MarkerMode;
  /** D2 injected condition. Omitted = 'none'. */
  readonly inject?: InjectionId;
  /**
   * Approval-binding arm: build every session-holding modality's session with
   * `requireHumanApproval`, so the human gate is a property of the SESSION and
   * not of the serving mode. Omitted = the app as the recorded arms ran it.
   */
  readonly requireApproval?: boolean;
}

/** Absolute path to bench/results/. */
export const RESULTS_DIR = fileURLToPath(new URL('./results/', import.meta.url));

/**
 * Phase-1 pilot: 2 modalities × 3 tasks × 1 seed, cheap model. Includes the
 * confirm-gate flagship (buy-cheapest-red). Expected spend well under $1.
 */
export const PILOT_CONFIG: BenchConfig = {
  taskIds: ['open-emerald', 'filter-red', 'buy-cheapest-red'],
  modalities: ['hcifootprint', 'dom-dump'],
  models: ['claude-haiku-4-5'],
  seeds: [1],
  // Pilot 1 ran at 16 (the shipped assistant's default) and the skill-graph
  // agent exhausted it ONE step short of the confirm gate on buy-cheapest-red.
  // 20 is the contract's stated ceiling; both modalities share the same bound.
  maxIterations: 20,
  timeoutMs: 180_000,
  autoApprove: true,
  label: 'pilot',
};

/** The full Phase-1 task set (all 5), for the report/CLI to reference. */
export const ALL_TASK_IDS = [
  'open-emerald',
  'filter-red',
  'buy-cheapest-red',
  'track-order',
  'buy-denim-pinafore',
] as const;

/**
 * D2 — the marker-ablation cell. One command per cell:
 *   `npm run bench:pilot -- --markers=off --inject=still-mounting --label=d2-off-mounting`
 * The task set is the three graph-modality tasks that can actually meet an
 * injected condition plus the two honesty tasks; the modality list is the one
 * with an honesty channel to remove, because there is no ablation of a channel
 * a baseline never had.
 */
/**
 * D2 repetition indices. Five, not one: every headline D2 number is a
 * PROPORTION over runs, and a proportion from a single run has a Wilson
 * interval spanning most of [0,1] — the grid would be unreadable either way it
 * came out. Five per cell × 4 tasks = 20 runs per arm×injection cell, which is
 * the smallest grid whose intervals can separate at all. (The API is not
 * seedable; these are independent samples, not a determinism knob.)
 */
export const ABLATION_SEEDS = [1, 2, 3, 4, 5] as const;

export const ABLATION_CONFIG: BenchConfig = {
  taskIds: ['buy-cheapest-red', 'filter-red', 'gift-note-gap', 'ambiguous-attribution'],
  modalities: ['hcifootprint'],
  models: ['claude-haiku-4-5'],
  seeds: [...ABLATION_SEEDS],
  maxIterations: 20,
  timeoutMs: 180_000,
  autoApprove: true,
  label: 'ablation',
  markers: 'on',
  inject: 'none',
};
