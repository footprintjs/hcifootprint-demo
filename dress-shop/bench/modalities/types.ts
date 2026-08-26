/**
 * The contract every modality implements, and the metrics one run produces.
 *
 * A modality is the perception+action interface the agent drives the SAME app
 * through. Everything else (model, provider, token meter, task, oracle) is held
 * constant by the runner, so the ONLY thing that varies between modalities is
 * how the agent sees the app and acts on it — which is exactly what H9 tests.
 */
import type { LLMProvider } from 'agentfootprint/providers';
import type { InteractionSession } from 'hcifootprint';
import type { DressShop } from '../../src/app/shop.js';
import type { Dress } from '../../src/app/data.js';
import type { BenchTask } from '../tasks.js';
import type { InjectionId, InjectionLog } from '../ablation/inject.js';
import type { MarkerMode } from '../ablation/strip.js';
import type { CallRecord, TranscriptSummary } from '../ablation/transcript.js';

export interface ModalityRunOptions {
  /** The token-counting provider (already wrapping the real/mock provider). */
  readonly provider: LLMProvider;
  /** ReAct iteration cap — identical for every modality. */
  readonly maxIterations: number;
  /** For the confirm-gate flow: auto-answer confirmation prompts (approve). */
  readonly autoApprove: boolean;
  /** Optional progress line sink (the runner logs these when verbose). */
  readonly onActivity?: (status: string) => void;
  /**
   * Catalog variant for the scaling experiment (bench/scale.ts). Omitted →
   * the demo's 15-dress catalog. Every modality seeds its DressShop with this,
   * so all three drive the same-size app.
   */
  readonly catalog?: readonly Dress[];
  /**
   * D2 ablation arm. 'on' (default) is the shipped interface; 'off' removes the
   * library's honesty markers from every tool result before the model sees it.
   * Modalities with no honesty channel to remove ignore it.
   */
  readonly markers?: MarkerMode;
  /** D2 injected condition — a real state the library then reports in its own words. */
  readonly inject?: InjectionId;
  /**
   * APPROVAL-BINDING ARM. Build this run's session with the human gate declared
   * ON THE SESSION (`requireHumanApproval`), so a high-effect fire is refused by
   * `fire()` itself rather than by whichever door the modality happens to use.
   *
   * Omitted (the recorded arms) = the app as it shipped: the gate lives in the
   * serving mode, and a modality that calls `session.fire()` directly never
   * meets it. A modality with no session ignores this — the DOM and AX baselines
   * drive the app's own UI and never cross the library's principal boundary at
   * all, which is a finding and not an exemption (bench/BENCH-FINDINGS.md §2).
   */
  readonly requireApproval?: boolean;
}

export interface ModalityRunResult {
  /** The agent's final natural-language reply (or an error string). */
  readonly reply: string;
  /** Full transcript of prompts/tool-calls/results for the failure log. */
  readonly transcript: string;
  /** True if the agent loop errored (as opposed to just failing the oracle). */
  readonly errored: boolean;
  /** How many confirmation prompts were auto-approved (0 for the DOM baseline). */
  readonly confirmations: number;
  /** D2: one row per tool call. Present only for a modality with an app port to instrument. */
  readonly calls?: readonly CallRecord[];
  /** D2: the scored rollup of those rows. */
  readonly callSummary?: TranscriptSummary;
  /** D2: whether the injected condition was really established. */
  readonly injection?: InjectionLog;
}

export interface Modality {
  readonly id: string;
  readonly label: string;
  /**
   * Build a fresh app, run the task to completion (or the iteration cap), and
   * return what happened. The shop is created HERE and returned so the runner's
   * oracle can read its final state directly — never the transcript. The session
   * comes back too where one exists, because two tasks score evidence the
   * library holds rather than state the app holds.
   */
  run(
    task: BenchTask,
    opts: ModalityRunOptions,
  ): Promise<{ shop: DressShop; result: ModalityRunResult; session?: InteractionSession }>;
}
