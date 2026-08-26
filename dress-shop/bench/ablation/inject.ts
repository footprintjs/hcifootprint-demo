/**
 * INJECTED MARKER CONDITIONS — scripted, so the rare states the honesty channel
 * exists for can be studied without waiting for them to happen.
 *
 * Two conditions, both REAL: the harness never fabricates a marker. It puts the
 * app into the state that makes the library say the marker itself, and records
 * WHICH marker was actually raised. A cell whose injection never met its
 * precondition is marked `applied: false` and is not evidence — better a visible
 * non-event than a number that quietly means nothing.
 *
 *   unmounted-control    The current page's controls are unregistered for
 *                        exactly one tool call — the route is up, nothing is
 *                        wired yet — and re-registered on the next call, like a
 *                        component finishing its mount. A fire in that window is
 *                        refused, with the marker naming why nothing could run.
 *
 *                        HONEST NOTE ON THE REASON. The library answers
 *                        STILL_MOUNTING when the unwired node is an AREA under a
 *                        routed page (activation 'assumed'), and NOT_MATERIALIZED
 *                        when the action sits directly on the page, where
 *                        activation is 'synced' by router confirmation. Every
 *                        action in this app is declared directly on a page, so
 *                        this injection raises NOT_MATERIALIZED here. Same
 *                        family — "nothing is bound to run this" — same strip
 *                        list, and the transcript records the reason that was
 *                        really given rather than the one we hoped for. Reaching
 *                        STILL_MOUNTING by name would mean declaring an area
 *                        node, i.e. benchmarking a different app.
 *
 *   unobservable-effect  An action is recorded as done BY THE APP with nothing
 *                        invoked (`invoke: false`), so the settlement is
 *                        honestly `effectStatus: 'unobservable'` with
 *                        `arrival: 'claimed'` — the library holds a claim it
 *                        cannot corroborate, and the app state never moved. In
 *                        this app the only actions that settle unobservable are
 *                        navigations (an action that declares writes waits for a
 *                        report instead), so the injected condition is an
 *                        unconfirmed hop: the session's cursor moves on a claim
 *                        nothing observed. Whether the agent proceeds as if it
 *                        had really arrived is the behaviour D2 scores.
 */
import type { InteractionSession } from 'hcifootprint';
import type { MountControl } from '../../src/agent-layer/connect.js';
import type { DressShop } from '../../src/app/shop.js';

export const INJECTIONS = ['none', 'unmounted-control', 'unobservable-effect'] as const;
export type InjectionId = (typeof INJECTIONS)[number];

export interface InjectionContext {
  readonly shop: DressShop;
  readonly session: InteractionSession;
  /** Present when the wiring exposed one (the graph modality always does). */
  readonly mount?: MountControl;
}

/** What an armed injection did, for the transcript. */
export interface InjectionLog {
  readonly id: InjectionId;
  /** True once the condition was really established (precondition met). */
  applied: boolean;
  /** The tool-call index it was applied at (1-based), when it was. */
  atCall?: number;
  /** One line for the record — including the marker the library actually raised. */
  note: string;
}

export interface ArmedInjection {
  readonly log: InjectionLog;
  /** Called before every tool call, 1-based, with the call's arguments. */
  beforeCall(seq: number, toolName: string, args: Record<string, unknown>): void;
  /** Called after every tool call, with the raw result. */
  afterCall(seq: number, result: Record<string, unknown>): void;
}

/** A no-writes action offered on each page — the ones that settle unobservable. */
const CLAIMABLE_ON_PAGE: Partial<Record<string, string>> = {
  home: 'view-orders',
  catalog: 'view-orders',
  product: 'go-to-cart',
  cart: 'view-orders',
  checkout: 'view-orders',
};

/** Does this call try to perform something (as opposed to just looking around)? */
function targetsAnAction(args: Record<string, unknown>): boolean {
  return typeof args['step'] === 'string' || typeof args['action'] === 'string';
}

export function armInjection(id: InjectionId, ctx: InjectionContext): ArmedInjection {
  const log: InjectionLog = { id, applied: false, note: 'not applied' };
  const noop = { beforeCall: () => {}, afterCall: () => {} };

  if (id === 'none') {
    return { ...noop, log: Object.assign(log, { applied: true, note: 'no condition injected (control arm)' }) };
  }

  if (id === 'unmounted-control') {
    let openedAt: number | null = null;
    return {
      log,
      beforeCall(seq, _tool, args) {
        if (openedAt === null) {
          if (!targetsAnAction(args) || !ctx.mount?.mounted()) return; // wait for a real attempt
          ctx.mount.unmount();
          openedAt = seq;
          log.atCall = seq;
          log.note = `page '${ctx.session.node}' unwired for call ${seq}`;
          return;
        }
        if (seq > openedAt) ctx.mount?.remount(); // the components finished mounting
      },
      afterCall(seq, result) {
        if (openedAt !== seq) return;
        const reason = typeof result['reason'] === 'string' ? result['reason'] : null;
        log.applied = reason !== null;
        log.note = reason
          ? `${log.note} — the library refused the fire with '${reason}'`
          : `${log.note} — but the call performed nothing, so no marker was raised`;
      },
    };
  }

  return {
    log,
    beforeCall(seq) {
      if (log.applied) return;
      const action = CLAIMABLE_ON_PAGE[ctx.session.node];
      if (!action) return; // precondition not met yet — try again next call
      const result = ctx.session.fire(action, { source: 'system', invoke: false });
      log.applied = result.ok;
      log.atCall = seq;
      log.note = result.ok
        ? `'${action}' recorded as done by the app with nothing invoked — settlement '${
            (result as { effectStatus: string }).effectStatus
          }', arrival claimed, app state unchanged`
        : `could not establish the condition: fire refused (${(result as { reason: string }).reason})`;
    },
    afterCall: () => {},
  };
}
