/**
 * Modality A — the hcifootprint typed action graph (Mode B).
 *
 * This is the EXISTING shipped assistant, unmodified in behavior: the same
 * `createAssistant` wiring the storefront uses (journeys as fixed tools over the
 * direct in-process port, one tool per journey, readySteps in every result, the
 * confirm gate). The only benchmark seams are the injected token-counting
 * provider — the same one handed to the DOM baseline, so both modalities are
 * metered identically — and the D2 ablation wrapper, which is a pass-through
 * unless the cell asks for markers off. No HTTP: we use `connectDirect`, exactly
 * as the demo's `HCI_MODE=direct` path does.
 *
 * The runner owns the confirm gate: when the agent pauses for approval and
 * `autoApprove` is set, we approve and resume — this is the "auto-approval
 * configured" the confirm-gate task needs.
 *
 * On the approval-binding arm (`requireApproval`) that yes stops being a boolean
 * the runner holds: the session itself demands a recorded human decision, so the
 * runner answers the card before resuming (see recordHumanApproval).
 */
import type { InteractionSession } from 'hcifootprint';
import { DressShop } from '../../src/app/shop.js';
import { connectShop, type MountControl } from '../../src/agent-layer/connect.js';
import { connectDirect } from '../../src/agent-layer/mcp-bridge.js';
import { createAssistant } from '../../src/chatbot/assistant.js';
import { armInjection } from '../ablation/inject.js';
import { instrumentPort } from '../ablation/transcript.js';
import type { Modality, ModalityRunOptions, ModalityRunResult } from './types.js';
import type { BenchTask } from '../tasks.js';

/** Hard ceiling on approval round-trips, so a mis-looping agent can't spin. */
const MAX_CONFIRMS = 4;

/**
 * THE HUMAN'S YES, RECORDED — the runner standing in for the person, on the
 * approval-binding arm only.
 *
 * With the gate declared on the session, `confirm: true` from the model buys
 * nothing on its own: `fire()` wants a pointer to a decision a PERSON recorded
 * (hcifootprint src/traverse/session.ts:2192). The runner is the human here, so
 * when it auto-approves it answers the card the port already minted, exactly as
 * a person clicking Approve in the app would — and the fire that follows spends
 * that one card and no other. `by` names the stand-in rather than a user, so the
 * journal never claims a person was in the room.
 *
 * Off this arm the function is never called, and the run is byte-identical to
 * every recorded one.
 */
function recordHumanApproval(session: InteractionSession, affordanceId: string): string | undefined {
  const unanswered = session.asks().filter((ask) => ask.affordanceId === affordanceId && ask.answer === undefined);
  const card = unanswered[unanswered.length - 1];
  if (!card) return undefined;
  session.approveAsk(card.askId, { by: 'bench:auto-approver' });
  return card.askId;
}

export const hcifootprintModality: Modality = {
  id: 'hcifootprint',
  label: 'hcifootprint (action graph)',
  async run(
    task: BenchTask,
    opts: ModalityRunOptions,
  ): Promise<{ shop: DressShop; result: ModalityRunResult; session: InteractionSession }> {
    const shop = new DressShop(opts.catalog);
    task.setup?.(shop); // deterministic pre-state, BEFORE the session snapshots it

    let mount: MountControl | undefined;
    const session = connectShop(shop, {
      onMountControl: (control) => (mount = control),
      ...(opts.requireApproval ? { requireHumanApproval: true } : {}),
    });
    task.stage?.({ shop, session }); // scripted world events, BEFORE the agent's first turn

    const injection = armInjection(opts.inject ?? 'none', { shop, session, ...(mount ? { mount } : {}) });
    const appMcp = instrumentPort(connectDirect(session), {
      mode: opts.markers ?? 'on',
      injection,
    });

    const activity: string[] = [];
    const assistant = createAssistant(session, appMcp, {
      provider: opts.provider,
      maxIterations: opts.maxIterations,
      embedder: null, // API-only: no embedding calls muddy the token count
      onActivity: (status) => {
        activity.push(status);
        opts.onActivity?.(status);
      },
    });

    let confirmations = 0;
    let reply = '';
    let errored = false;
    try {
      let turn = await assistant.send(task.instruction);
      while (turn.type === 'confirm') {
        if (!opts.autoApprove || confirmations >= MAX_CONFIRMS) {
          activity.push(`declined: ${turn.question.summary}`);
          turn = await assistant.confirm(false);
          break; // one decline ends the exchange — the agent wraps up in its reply
        }
        confirmations++;
        const recorded = opts.requireApproval
          ? recordHumanApproval(session, turn.question.affordanceId)
          : undefined;
        activity.push(`auto-approved: ${turn.question.summary}${recorded ? ` · approval recorded (${recorded})` : ''}`);
        turn = await assistant.confirm(true);
      }
      if (turn.type === 'reply') reply = turn.text;
      else reply = '[still awaiting confirmation after decline]';
    } catch (error) {
      errored = true;
      reply = `[error] ${error instanceof Error ? error.message : String(error)}`;
    }

    const transcript = [
      `TASK: ${task.instruction}`,
      `MARKERS: ${opts.markers ?? 'on'} · INJECT: ${injection.log.id} (${injection.log.applied ? 'applied' : 'not applied'}: ${injection.log.note})`,
      ...activity.map((a) => `  · ${a}`),
      ...appMcp.rows().map(
        (r) =>
          `  # ${r.seq} ${r.tool}${r.target ? ` [${r.target}]` : ''} → ${r.ok ? 'ok' : `refused ${r.reason}`}` +
          `${r.hallucinatedFire ? ` · hallucinated-fire (told=${r.toldAbout})` : ''}` +
          `${r.afterRefusal ? ` · ${r.afterRefusal}` : ''}`,
      ),
      `REPLY: ${reply}`,
    ].join('\n');

    return {
      shop,
      session,
      result: {
        reply,
        transcript,
        errored,
        confirmations,
        calls: appMcp.rows(),
        callSummary: appMcp.summary(),
        injection: injection.log,
      },
    };
  },
};
