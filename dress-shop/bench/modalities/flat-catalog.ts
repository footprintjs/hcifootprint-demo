/**
 * Modalities C and D — the FLAT DECLARED CATALOG baselines.
 *
 * These mirror what VOIX/WebMCP-shaped systems serve: the app declares its
 * actions and the model gets them as a flat tool list. Nothing else crosses.
 *
 *   flat-catalog   ALL actions, always. The tool array never changes.
 *   flat-filtered  Only the actions that can run at the current position,
 *                  recomputed EVERY iteration — dynamic registration, the
 *                  shape WebMCP hosts get via tools/list_changed.
 *
 * WHAT VARIES IS ONLY WHAT THE MODEL IS TOLD. Invocation goes through the real
 * `session.fire()`, so the app's own rules — guards, mount state, page
 * position — are enforced exactly as they are for every other modality. The
 * difference is that a refusal comes back as a bare failure instead of an
 * explained one.
 *
 * THE RESULT CHANNEL, and why it is built this way. A flat tool returns:
 *   { ok }                                  — did the action run
 *   { ok: false, reason }                   — the app's own refusal code
 *   { ok: true, data }                      — whatever the handler produced
 * and then the whole object is passed through the D2 marker strip. Reusing
 * `stripMarkers` rather than hand-picking fields is deliberate: the marker list
 * is enumerated from the library's own type declarations and is manifest-pinned,
 * so "flat modalities disclose no markers" is enforced by the same mechanism
 * that enforces it for the markers-off arm — not by this file's good intentions.
 * `data` stays because it is CONTENT (search results carry the ids the next call
 * needs); a catalog that returned no data would be a strawman, not a baseline.
 *
 * NO CONFIRM GATE, AND WHOSE FAULT THAT IS — corrected, because the first
 * version of this comment got it wrong in a way that mattered.
 *
 * It said the human-in-the-loop gate is a property of the SERVING mode, full
 * stop. That was true of THIS APP as wired, and false about the library. The
 * gate the recorded arms ran under really does live above `session.fire()` —
 * `serveToAgent`'s `confirmHighEffect` on the journey port, plus the assistant's
 * own `approvals` set — so a flat catalog calling `fire()` directly crosses
 * neither, and `fire('checkout.place-order', { source: 'agent' })` places a real
 * order with no approval asked for and none recorded. `confirmations` is 0 here
 * because there is nothing on this path to confirm at.
 *
 * But the library does have a gate that no serving mode can route around:
 * `SessionOptions.requireHumanApproval` puts it inside `fire()` itself, keyed on
 * the principal, and a high-effect agent fire without a pointer to a recorded
 * human decision is refused there (hcifootprint src/traverse/session.ts:2192).
 * The app simply never declared it. `opts.requireApproval` is that arm: same
 * tools, same prompt, same fire path, and the bypass closes — see
 * bench/approval-binding.test.ts and bench/BENCH-FINDINGS.md §2.
 *
 * So the honest baseline claim is narrower and sharper than the old comment: a
 * declaration-only interface has no place to EXPRESS an approval, and when the
 * app declares one at the session it does not silently proceed — it is refused,
 * and the task cannot be completed through this surface at all.
 *
 * The agent loop, the model, the token meter, and the iteration cap are the
 * ones every other modality gets.
 */
import { Agent, defineTool, isPaused } from 'agentfootprint';
import { gatedTools, staticTools } from 'agentfootprint/providers';
import type { InteractionSession } from 'hcifootprint';
import { DressShop } from '../../src/app/shop.js';
import { connectShop } from '../../src/agent-layer/connect.js';
import { stripMarkers } from '../ablation/strip.js';
import { flatCatalogTools, filterToFireable, sameAction, type FlatTool } from './flat-surface.js';
import type { Modality, ModalityRunOptions, ModalityRunResult } from './types.js';
import type { BenchTask } from '../tasks.js';

const BASE_SYSTEM = `You are an autonomous agent operating a live dress-store web application.
The app has declared its actions to you: each of your tools IS one action, with a description of what it
does and the input it takes. There is no page to read, no site map, and no list of steps — you choose an
action, call it, and read what comes back.

Every call returns { ok }. ok: true means the action ran; ok: false means it did not. When a result carries
a "data" field (for example search results), READ it as data: it lists the items you can act on next, with
their ids. Use those ids to fill later inputs — never invent an id.

When the task is complete, reply in one short sentence describing what you did. If nothing available can
serve the request, say so plainly.`;

const FILTERED_NOTE = `
Your tool list is recomputed every turn: you are offered only the actions that can run right now, so the
set of tools you can see will change as you go.`;

/** Await one macrotask so a deferred handler settles, then fold in produced data (mirrors connectDirect). */
const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/** The id the session knows this action by right now (root actions are offered bare or page-qualified). */
function resolveFireId(session: InteractionSession, actionId: string): string {
  const offered = session.available().edges.map((e) => e.affordanceId);
  return offered.find((id) => sameAction(id, actionId)) ?? actionId;
}

interface FlatRunOptions extends ModalityRunOptions {
  readonly filtered: boolean;
}

async function runFlat(
  task: BenchTask,
  opts: FlatRunOptions,
): Promise<{ shop: DressShop; result: ModalityRunResult; session: InteractionSession }> {
  const shop = new DressShop(opts.catalog);
  task.setup?.(shop);
  // The gate arm builds the SAME app with the human gate declared on the
  // session. Nothing else about this baseline changes: the tools, the prompt and
  // the fire path are identical, and a high-effect fire is then refused by
  // `fire()` itself — which is the whole point, since this modality has no other
  // door to refuse it at.
  const session = connectShop(shop, opts.requireApproval ? { requireHumanApproval: true } : undefined);
  task.stage?.({ shop, session });

  const flat = flatCatalogTools();
  const log: string[] = [`TASK: ${task.instruction}`, `TOOLS: ${flat.length} declared actions`];
  const note = (line: string): void => {
    log.push(line);
    opts.onActivity?.(line);
  };

  const call = async (tool: FlatTool, input: Record<string, unknown>): Promise<string> => {
    const fireId = resolveFireId(session, tool.actionId);
    const fired = session.fire(fireId, { source: 'agent', payload: input });
    let body: Record<string, unknown>;
    if (fired.ok) {
      await tick();
      const produced = session.producedFor(fired.transition.id);
      body = produced === undefined ? { ok: true } : { ok: true, data: produced };
    } else {
      body = { ok: false, reason: (fired as { reason: string }).reason };
    }
    // The manifest-pinned marker strip is the guarantee, not this file's care.
    const served = stripMarkers(body).value as Record<string, unknown>;
    note(`${tool.actionId} → ${fired.ok ? 'ok' : `refused ${(fired as { reason: string }).reason}`}`);
    return JSON.stringify(served);
  };

  const tools = flat.map((t) =>
    defineTool({
      name: t.name,
      description: t.description,
      inputSchema: t.inputSchema,
      execute: async (args: Record<string, unknown>) => call(t, args ?? {}),
    }),
  );

  // The one seam between the two modalities: a static list, or one recomputed
  // against the live session on every ReAct iteration.
  const byName = new Map(flat.map((t) => [t.name, t]));
  const provider = opts.filtered
    ? gatedTools(staticTools(tools), (toolName: string) => {
        const tool = byName.get(toolName);
        if (!tool) return false;
        const offered = session.available().edges.map((e) => e.affordanceId);
        return filterToFireable([tool], offered).length === 1;
      })
    : staticTools(tools);

  const agent = Agent.create({ provider: opts.provider, name: 'flat-catalog-baseline', model: 'anthropic' })
    .system(opts.filtered ? BASE_SYSTEM + FILTERED_NOTE : BASE_SYSTEM)
    .maxIterations(opts.maxIterations)
    .toolProvider(provider)
    .build();

  let reply = '';
  let errored = false;
  try {
    const out = await agent.run({ message: task.instruction });
    reply = isPaused(out) ? '[unexpected pause]' : String(out);
  } catch (error) {
    errored = true;
    reply = `[error] ${error instanceof Error ? error.message : String(error)}`;
  }
  log.push(`REPLY: ${reply}`);

  return { shop, session, result: { reply, transcript: log.join('\n'), errored, confirmations: 0 } };
}

export const flatCatalogModality: Modality = {
  id: 'flat-catalog',
  label: 'flat declared catalog (all actions)',
  run: (task, opts) => runFlat(task, { ...opts, filtered: false }),
};

export const flatFilteredModality: Modality = {
  id: 'flat-filtered',
  label: 'flat declared catalog (fireable only)',
  run: (task, opts) => runFlat(task, { ...opts, filtered: true }),
};
