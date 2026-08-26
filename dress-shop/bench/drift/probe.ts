/**
 * THE PROBE — one fixed walk through the whole app, driven by the library's own
 * headless harness (`testApp`) over the REAL wired session.
 *
 * Bring-your-own-session mode is deliberate. `testApp(graph, { resolvers })`
 * would mock the app, and a mocked app cannot lose a handler or fail to render a
 * page — the two drift classes that matter most would be unfalsifiable. Here the
 * session is the one `connectShop` builds, wired to the real DressShop, so a
 * mutant really is the shipped integration minus one thing.
 *
 * The walk visits every page and attempts every declared action, in an order a
 * shopper would: browse → search → filter → open → add → cart → checkout →
 * order → orders → track. It never throws (`tryFire`), so a mutant that breaks
 * step 3 still produces evidence for steps 4-10.
 *
 * Determinism: no clock, no randomness, no network, no model. The same mutant
 * yields the same observation every time — pinned by a test.
 */
import { testApp } from 'hcifootprint/testing';
import type { DriftReport } from 'hcifootprint/testing';
import { DressShop } from '../../src/app/shop.js';
import { connectShop } from '../../src/agent-layer/connect.js';
import { dressShopGraph } from '../../src/agent-layer/graph.js';
import type { Mutation } from './mutations.js';

/** One attempted step of the fixed walk. */
export interface ProbeStep {
  readonly step: string;
  readonly ok: boolean;
  readonly reason: string | null;
  /** Where the session cursor was after the attempt. */
  readonly node: string;
}

/** What one transition claimed, as the library recorded it. */
export interface ProbeTransition {
  readonly affordanceId: string;
  readonly outcome: string;
  readonly effectVerified: boolean | 'unobservable' | null;
  readonly declaredDestination: string | null;
  readonly arrival: string | null;
  /** Guard keys the session took on faith because the state view never held them. */
  readonly guardUnevaluated: readonly string[];
}

export interface ProbeObservation {
  readonly steps: readonly ProbeStep[];
  readonly transitions: readonly ProbeTransition[];
  /** The library's own release-readiness report over the run. */
  readonly report: {
    readonly ok: boolean;
    readonly effectDrift: readonly string[];
    readonly unevaluatedGuards: readonly string[];
    readonly gaps: readonly string[];
  };
  /** The app's own end state — the behaviour fingerprint, independent of any checker. */
  readonly appState: {
    readonly page: string;
    readonly resultIds: readonly string[];
    readonly activeColor: string;
    readonly selectedDressId: string;
    readonly cartIds: readonly string[];
    readonly lastOrderId: string;
    readonly orderStatusMessage: string;
  };
}

/** The fixed walk. Ids are qualified; root actions are named bare, as the session serves them. */
const WALK: ReadonlyArray<{ step: string; payload?: unknown }> = [
  { step: 'home.browse-dresses' },
  { step: 'catalog.search-dresses', payload: { query: 'dress' } },
  { step: 'catalog.filter-by-color', payload: { color: 'red' } },
  { step: 'catalog.view-dress', payload: { dressId: 'd3' } },
  { step: 'product.add-to-cart' },
  { step: 'go-to-cart' },
  { step: 'cart.proceed-to-checkout' },
  { step: 'checkout.place-order' },
  { step: 'view-orders' },
  { step: 'orders.check-order-status', payload: { orderId: 'ord-1' } },
];

/** Run the fixed walk against the clean app, or against one mutant. */
export async function probe(mutation?: Mutation): Promise<ProbeObservation> {
  const shop = new DressShop();
  const declaration = mutation?.declaration;
  const wiring = mutation?.wiring(shop) ?? {};
  const session = connectShop(shop, {
    mutation: {
      ...wiring,
      ...(declaration ? { graph: dressShopGraph(declaration) } : {}),
    },
  });
  const app = testApp({ session });

  const steps: ProbeStep[] = [];
  for (const { step, payload } of WALK) {
    // Driven as the AGENT, through the real Mode B port — the population the
    // study is about, and the only tier the materialisation gate applies to. A
    // `user`-tier fire is the app reporting its own motion and is never gated,
    // so a probe that drove it would score every unwired control as fine.
    const result = await app.agent.do(step, {
      ...(payload !== undefined ? { input: payload } : {}),
      confirm: true, // the confirm gate is a different study (D2); never the drift signal
    });
    steps.push({
      step,
      ok: result['ok'] === true,
      reason: typeof result['reason'] === 'string' ? result['reason'] : null,
      node: session.node,
    });
  }
  await app.settled();

  const report: DriftReport = app.report();
  const state = shop.state;
  return {
    steps,
    transitions: session.transitions().map((t) => ({
      affordanceId: t.cause.affordanceId ?? `(${t.cause.kind})`,
      outcome: t.outcome,
      effectVerified: t.effectVerified ?? null,
      declaredDestination: t.toNodeClaimed === true ? (t.toNode ?? null) : null,
      arrival: t.arrival ?? null,
      guardUnevaluated: [...(t.guardUnevaluated ?? [])],
    })),
    report: {
      ok: report.ok,
      effectDrift: report.effectDrift.map((d) => d.affordanceId).sort(),
      unevaluatedGuards: report.unevaluatedGuards.map((g) => `${g.affordanceId}:${g.keys.join('+')}`).sort(),
      gaps: report.gaps.map((g) => `${g.kind}:${g.reason ?? ''}:${g.affordanceId ?? ''}`).sort(),
    },
    appState: {
      page: state.page,
      resultIds: state.results.map((d) => d.id),
      activeColor: state.activeColor ?? '',
      selectedDressId: state.selectedDress?.id ?? '',
      cartIds: state.cart.map((d) => d.id),
      lastOrderId: state.lastOrder?.id ?? '',
      orderStatusMessage: state.orderStatusMessage ?? '',
    },
  };
}

/**
 * The BEHAVIOUR fingerprint — what the APP did, with nothing the library says
 * about it. Two runs with the same fingerprint are indistinguishable to a user.
 */
export function behaviourFingerprint(observation: ProbeObservation): string {
  return JSON.stringify({
    steps: observation.steps.map((s) => `${s.step}:${s.ok ? 'ok' : s.reason}@${s.node}`),
    appState: observation.appState,
  });
}

/**
 * The INTERFACE fingerprint — what the library SAID about the run: refusals,
 * whether each effect could be corroborated, whether each declared arrival was
 * observed, and which guard keys it had to take on faith.
 *
 * Two fingerprints, because two drift classes are real without being visible in
 * the same place. A guard rewritten to read a key nothing produces does not
 * break the app at all — the library serves the action WITH `guardUnevaluated`
 * rather than refusing it, which is the whole honesty stance — so its only trace
 * is here. A mutant that moves NEITHER fingerprint is indistinguishable from the
 * clean app in every channel there is, and that IS a corpus bug: nothing could
 * ever have caught it, so counting it as a miss would slander the checkers.
 */
export function interfaceFingerprint(observation: ProbeObservation): string {
  return JSON.stringify({
    steps: observation.steps.map((s) => `${s.step}:${s.ok ? 'ok' : s.reason}`),
    transitions: observation.transitions.map(
      (t) => `${t.affordanceId}:${t.outcome}:${t.effectVerified}:${t.arrival ?? '-'}:${t.guardUnevaluated.join('+')}`,
    ),
  });
}
