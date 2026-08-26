/**
 * THE FEATURE LAB — every 2.x protocol feature triggerable from the chat by
 * a bracket command, against the LIVE shop, so each one can be fired and
 * checked in conversation. Nothing here is simulated: every scene runs the
 * real runtime and prints the real record (manifest, refusal, snapshot) —
 * checking the demo IS checking the library.
 *
 *   [features]            list the scenes and the lab switch
 *   [hitl]                the agent must not guess a size — asks you
 *   [hitl late]           answer again AFTER it settled — kept, quoted
 *   [walk]                a 5-step agent walk that really fills the cart
 *   [walk break <reason>] you stop the walk mid-route — reason on record
 *   [walk owned]          agent pre-plans the human-owned step — refused
 *   [channel gap]         ask for a kind no page collects — counted, not blocked
 *   [lab on] / [lab off]  the feature-enable switch
 */
import { beginWalk } from 'hcifootprint';
import type {
  ActionPlanManifest,
  ActionPlanStep,
  InputRequestHandle,
} from 'hcifootprint';
import type { DressShop } from '../app/shop.js';
import { bindShopActions, type BoundShop } from './bind.js';
import { ShopRequestDesk } from './request-desk.js';

export interface SceneResult {
  readonly lines: readonly string[];
  /** When set, the chat front-end owns the conversation until the request
   *  settles — that hand-off IS the HITL feature. */
  readonly request?: InputRequestHandle;
}

export interface FeatureLab {
  /** Handles one chat line. Undefined = not a bracket command, send it to
   *  the assistant as normal conversation. */
  handle(line: string): Promise<SceneResult | undefined>;
  readonly enabled: boolean;
  readonly bound: BoundShop;
  /** The web adapter's requestId → handle map (see request-desk.ts). */
  readonly desk: ShopRequestDesk;
}

const HELP: readonly string[] = [
  'feature lab — bracket commands run the REAL action runtime on the live shop:',
  '  [hitl]                 the agent must not guess your size — it asks; wrong answers teach',
  '  [hitl late]            answer the settled request again — kept and quoted, never adopted',
  '  [walk]                 5-step agent walk (browse→search→filter→open→add-to-cart)',
  '  [walk break <reason>]  stop that walk mid-route — your reason goes on the record',
  '  [walk owned]           the agent pre-plans place-order (human-owned) — refused, nothing runs',
  '  [channel gap]          ask for a kind no page collects — a counted gap, never a blocker',
  '  [lab off] / [lab on]   the feature-enable switch',
];

function formatManifest(manifest: ActionPlanManifest): string[] {
  const lines: string[] = [];
  manifest.rows.forEach((row, index) => {
    const mark =
      row.status === 'ran' ? '✓' : row.status === 'refused' ? '✗' : '·';
    const why =
      row.refusal !== undefined ? ` — ${String(row.refusal)}` : '';
    lines.push(`  ${mark} step ${index} ${row.definition.definitionId} [${row.status}]${why}`);
  });
  if (manifest.interrupted) {
    lines.push(
      `  ■ interrupted by '${manifest.interrupted.by}' before step ${manifest.interrupted.beforeStep} — "${manifest.interrupted.reason}"`,
    );
  }
  const c = manifest.counts as Record<string, number>;
  lines.push(
    `  counts: ${Object.entries(c)
      .map(([k, v]) => `${k}=${String(v)}`)
      .join(' ')}  completed=${String(manifest.completed)}`,
  );
  return lines;
}

export function createFeatureLab(shop: DressShop): FeatureLab {
  const bound = bindShopActions(shop);
  const desk = new ShopRequestDesk(bound.runtime);
  let enabled = process.env['HCI_LAB'] !== '0';
  let lastRequest: InputRequestHandle | undefined;

  const walkPlan = (): ActionPlanStep[] => [
    { action: bound.actions.browse },
    { action: bound.actions.search, input: 'dress' },
    { action: bound.actions.filterByColor, input: 'red' },
    { action: bound.actions.openDress, input: 'd3' },
    { action: bound.actions.addToCart },
  ];

  async function run(command: string): Promise<SceneResult> {
    if (command === 'lab on') {
      enabled = true;
      return { lines: ['feature lab: ON'] };
    }
    if (command === 'lab off') {
      enabled = false;
      return { lines: ['feature lab: OFF — [lab on] to re-enable'] };
    }
    if (!enabled) {
      return { lines: ['the feature lab is off — [lab on] to enable it'] };
    }
    if (command === 'features' || command === 'lab' || command === 'help') {
      return { lines: HELP };
    }

    if (command === 'hitl') {
      // Ground the offered set in LIVE app data: the sizes actually in
      // stock for red dresses right now — never a hard-coded list.
      const inStock = shop.search('red');
      const sizes = [...new Set(inStock.map((dress) => dress.size))].sort();
      const request = desk.track(bound.runtime.requestInput({
        question: `Red dresses come in ${sizes.join('/')} — which size should I put in the cart?`,
        of: 'dress.size',
        from: 'user',
        offered: sizes,
      }));
      lastRequest = request;
      const routed = request.snapshot().surfaces.map((s) => s.surface);
      return {
        lines: [
          `the agent reached a value it must not guess. request ${request.ref.requestId} is OPEN,`,
          `routed to: ${routed.length > 0 ? routed.join(', ') : '(no collecting surface — counted as a gap)'}`,
          `offered (from live stock): ${sizes.map((size) => `'${size}'`).join(', ')}`,
          `try a WRONG answer first (e.g. XL) to see the refusal teach — the request stays open.`,
        ],
        request,
      };
    }

    if (command === 'hitl late') {
      if (lastRequest === undefined) {
        return { lines: ['no request yet — run [hitl] first'] };
      }
      const snapshotBefore = lastRequest.snapshot();
      if (snapshotBefore.state === 'open') {
        return { lines: ['the request is still open — settle it first, then come back'] };
      }
      const offered = snapshotBefore.offered[0]?.value ?? 'S';
      const after = lastRequest.answer(offered, 'user');
      return {
        lines: [
          `late answer '${offered}' sent AFTER the terminal ('${snapshotBefore.state}').`,
          `state is still '${after.state}' — first terminal wins, and the loser is KEPT:`,
          `  lateAnswers: ${JSON.stringify(after.lateAnswers)}`,
          'quoted, never adopted, never reopening.',
        ],
      };
    }

    if (command === 'walk') {
      const cartBefore = shop.state.cart.length;
      const walk = beginWalk(bound.runtime, 'agent');
      const manifest = await walk.run(walkPlan());
      return {
        lines: [
          `walk ${manifest.walk} — one admitted plan, no model call between steps:`,
          ...formatManifest(manifest),
          `the cart REALLY changed: ${String(cartBefore)} → ${String(shop.state.cart.length)} item(s) — check with /state.`,
        ],
      };
    }

    if (command === 'walk break' || command.startsWith('walk break ')) {
      const reason = command.slice('walk break'.length).trim();
      const walk = beginWalk(bound.runtime, 'agent');
      let armRefusal: string | undefined;
      let armed = false;
      const manifest = await walk.run(walkPlan(), {
        onRow: () => {
          if (armed) return;
          armed = true;
          try {
            // The person breaks the route mid-walk. The reason is REQUIRED:
            // a break without one leaves the model replanning blind.
            walk.interrupt({ by: 'user', reason });
          } catch (refusal) {
            armRefusal = String(refusal instanceof Error ? refusal.message : refusal);
          }
        },
      });
      if (armRefusal !== undefined) {
        return {
          lines: [
            'the library REFUSED the break:',
            `  ${armRefusal}`,
            'give the reason in the bracket: [walk break wrong color — I meant blue]',
            ...formatManifest(manifest),
          ],
        };
      }
      return {
        lines: [
          `you broke the walk after step 0 — the reason is ON THE RECORD, so the`,
          `agent replans knowing WHY, instead of replanning the same thing:`,
          ...formatManifest(manifest),
        ],
      };
    }

    if (command === 'walk owned') {
      const ordersBefore = shop.state.orders.length;
      const walk = beginWalk(bound.runtime, 'agent');
      try {
        await walk.run([
          { action: bound.actions.checkout },
          { action: bound.actions.placeOrder },
        ]);
        return { lines: ['UNEXPECTED: the plan was admitted — this should never print'] };
      } catch (refusal) {
        return {
          lines: [
            'admission refused the whole plan BEFORE anything ran:',
            `  ${String(refusal instanceof Error ? refusal.message : refusal)}`,
            `orders unchanged: ${String(ordersBefore)} → ${String(shop.state.orders.length)}.`,
            'place-order is declared decisionOwner: human — an agent cannot pre-plan it.',
          ],
        };
      }
    }

    if (command === 'channel gap') {
      const request = desk.track(bound.runtime.requestInput({
        question: 'Should this order be gift-wrapped?',
        of: 'gift.wrap',
        from: 'user',
        offered: ['yes', 'no'],
      }));
      const routed = request.snapshot().surfaces;
      request.withdraw('demo over — the point was the gap record');
      const gaps = bound.runtime.channelGaps();
      return {
        lines: [
          `'gift.wrap' is a GOVERNED kind, but no page collects it.`,
          `the request still opened (routed to ${String(routed.length)} surfaces — prose is the honest fallback),`,
          'and the miss is now a COUNTED fact:',
          `  channelGaps: ${JSON.stringify(gaps)}`,
          'a month of these gaps is a backlog written by actual usage.',
        ],
      };
    }

    return {
      lines: [`unknown feature bracket [${command}] — [features] lists the scenes`],
    };
  }

  return {
    get enabled() {
      return enabled;
    },
    bound,
    desk,
    handle(line: string): Promise<SceneResult | undefined> {
      const match = /^\[(.+)\]$/.exec(line.trim());
      if (match === null) return Promise.resolve(undefined);
      return run(match[1]!.trim().toLowerCase());
    },
  };
}
