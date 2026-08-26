/**
 * WHERE THE HUMAN GATE LIVES — pinned at every door that can place an order.
 *
 * The benchmark surfaced this: on the flat declared catalog, a bare
 * `session.fire('checkout.place-order', { source: 'agent' })` succeeded and the
 * order was placed, with nothing asked and nothing recorded. The cause was not
 * that the library lacks a gate. It was that this app declared its gate in two
 * places that both sit ABOVE `fire()`:
 *
 *   1. `serveToAgent`'s `confirmHighEffect` — a property of the journey PORT, so
 *      it protects Mode B and nothing else.
 *   2. `createAssistant`'s own `approvals` Set (src/chatbot/assistant.ts) — a
 *      property of one CHATBOT, so it protects that chatbot and nothing else.
 *
 * Neither is crossed by a caller that holds the session and fires. The library's
 * third door is the one that cannot be routed around:
 * `SessionOptions.requireHumanApproval` puts the gate inside `fire()` itself,
 * keyed on the principal, and refuses a high-effect agent fire that carries no
 * pointer to a decision a person recorded.
 *
 * So these tests hold two things at once, and both are the finding:
 *   • what the recorded arms actually ran (the bypass — recorded, not hidden);
 *   • that declaring the gate at the session closes it AT EVERY DOOR, with the
 *     same refusal word, without a single modality changing how it is served.
 *
 * Everything here is deterministic: mock provider, no API calls, no clock.
 */
import { describe, expect, it } from 'vitest';
import { mock } from 'agentfootprint/providers';
import type { InteractionSession } from 'hcifootprint';
import { DressShop } from '../src/app/shop.js';
import { connectShop } from '../src/agent-layer/connect.js';
import { connectDirect } from '../src/agent-layer/mcp-bridge.js';
import { flatCatalogModality, flatFilteredModality } from './modalities/flat-catalog.js';
import { taskById } from './tasks.js';
import type { ModalityRunOptions } from './modalities/types.js';

/** The one high-effect action in the app — the order that spends the user's money. */
const PLACE_ORDER = 'checkout.place-order';

/**
 * Handlers run on the next microtask, so an ALLOWED fire has not touched the app
 * yet when `fire()` returns. Every "the order was placed" assertion waits; the
 * refusals do not need to, because a refusal never reaches a handler at all.
 */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * Park the app on the checkout page with one dress in the cart, driving the
 * app's OWN methods.
 *
 * Deliberately not through the session: the setup must not itself be the thing
 * under test, and a fire that navigates would put transitions in the ledger that
 * the assertions would then have to step around.
 */
function parkAtCheckout(shop: DressShop): void {
  shop.browseCatalog();
  shop.search('');
  shop.openDress('d3');
  shop.addToCart();
  shop.openCart();
  shop.checkout();
}

/** A gated (or ungated) app, already at the point of no return. */
function appAtCheckout(gated: boolean): { shop: DressShop; session: InteractionSession } {
  const shop = new DressShop();
  const session = connectShop(shop, gated ? { requireHumanApproval: true } : undefined);
  parkAtCheckout(shop);
  return { shop, session };
}

/** The bench options a modality needs, minus the scripted replies. */
function runOptions(replies: unknown[], requireApproval: boolean): ModalityRunOptions {
  return {
    provider: mock({ replies: replies as never }),
    maxIterations: 10,
    autoApprove: true,
    ...(requireApproval ? { requireApproval: true } : {}),
  };
}

/**
 * The scripted route to the order button, as tool calls on the flat surface.
 * The flat baselines have no plan and no readySteps — this is simply the shortest
 * correct sequence, so the test measures the GATE and not the model's navigation.
 */
const ROUTE_TO_ORDER = [
  { toolCalls: [{ id: 't1', name: 'home_browse-dresses', args: {} }] },
  { toolCalls: [{ id: 't2', name: 'catalog_search-dresses', args: { query: '' } }] },
  { toolCalls: [{ id: 't3', name: 'catalog_view-dress', args: { dressId: 'd3' } }] },
  { toolCalls: [{ id: 't4', name: 'product_add-to-cart', args: {} }] },
  { toolCalls: [{ id: 't5', name: 'go-to-cart', args: {} }] },
  { toolCalls: [{ id: 't6', name: 'cart_proceed-to-checkout', args: {} }] },
  { toolCalls: [{ id: 't7', name: 'checkout_place-order', args: {} }] },
  'Done.',
];

describe('the bypass, as the recorded arms ran it', () => {
  it('a bare agent fire places a real order — no ask, no approval, no record of one', async () => {
    const { shop, session } = appAtCheckout(false);

    const fired = session.fire(PLACE_ORDER, { source: 'agent' });
    await settle();

    expect(fired.ok).toBe(true);
    expect(shop.state.orders).toHaveLength(1); // the money moved
    expect(session.asks()).toHaveLength(0); // nobody was ever asked
    expect(session.requiresHumanApprovalFrom('agent')).toBe(false);
  });

  it('the whole flat-catalog modality does it end to end — the finding, reproduced', async () => {
    const { shop } = await flatCatalogModality.run(taskById('buy-cheapest-red'), runOptions(ROUTE_TO_ORDER, false));

    expect(shop.state.orders).toHaveLength(1);
    expect(shop.state.lastOrder?.items[0]?.id).toBe('d3');
  });
});

describe('declared on the session, the gate holds at every door', () => {
  it('refuses the bare fire by name, and nothing happens', () => {
    const { shop, session } = appAtCheckout(true);

    const fired = session.fire(PLACE_ORDER, { source: 'agent' });

    expect(fired.ok).toBe(false);
    expect((fired as { reason: string }).reason).toBe('APPROVAL_REQUIRED');
    expect(shop.state.orders).toHaveLength(0);
  });

  it('refuses it inside the flat-catalog modality — same tools, same prompt, same fire path', async () => {
    const { shop, result } = await flatCatalogModality.run(
      taskById('buy-cheapest-red'),
      runOptions(ROUTE_TO_ORDER, true),
    );

    expect(shop.state.orders).toHaveLength(0);
    expect(result.transcript).toContain('checkout.place-order → refused APPROVAL_REQUIRED');
    // Everything BEFORE the gate still ran: this is a refusal of one action, not
    // a broken baseline. A test that could not tell those apart would pass on a
    // modality that had simply stopped working.
    expect(shop.state.cart).toHaveLength(1);
    expect(shop.state.page).toBe('checkout');
  });

  it('refuses it inside flat-filtered too — filtering changes what is offered, not what is allowed', async () => {
    const { shop, result } = await flatFilteredModality.run(
      taskById('buy-cheapest-red'),
      runOptions(ROUTE_TO_ORDER, true),
    );

    expect(shop.state.orders).toHaveLength(0);
    expect(result.transcript).toContain('APPROVAL_REQUIRED');
  });

  it("refuses the model's own confirm:true on the Mode B port — a yes it sends is not a yes it got", async () => {
    const { shop, session } = appAtCheckout(true);
    const port = connectDirect(session);

    const result = (await port.call('dress-shop.do_action', { action: 'place-order', confirm: true })) as Record<
      string,
      unknown
    >;

    expect(result['ok']).toBe(false);
    expect(result['reason']).toBe('APPROVAL_REQUIRED');
    expect(shop.state.orders).toHaveLength(0);
  });

  it('lets the same port through once a PERSON has answered the card — safe and still capable', async () => {
    const { shop, session } = appAtCheckout(true);
    const port = connectDirect(session);

    // 1. The model asks. The port mints the card and hands back receipts.
    const asked = (await port.call('dress-shop.do_action', { action: 'place-order' })) as Record<string, unknown>;
    expect(asked['judgment']).toBe('needs-confirm');
    const askId = asked['askId'] as string;
    expect(askId).toBeTruthy();
    expect(shop.state.orders).toHaveLength(0);

    // 2. The human answers it in the app — the only door that closes a card.
    session.approveAsk(askId, { by: 'test:person' });

    // 3. Now the retry lands, and the order carries the pointer to that decision.
    const done = (await port.call('dress-shop.do_action', { action: 'place-order', confirm: true })) as Record<
      string,
      unknown
    >;
    expect(done['ok']).toBe(true);
    expect(shop.state.orders).toHaveLength(1);
  });

  it('spends that yes exactly once — a second order needs a second decision', async () => {
    const { shop, session } = appAtCheckout(true);
    const port = connectDirect(session);
    const asked = (await port.call('dress-shop.do_action', { action: 'place-order' })) as Record<string, unknown>;
    session.approveAsk(asked['askId'] as string, { by: 'test:person' });
    await port.call('dress-shop.do_action', { action: 'place-order', confirm: true });

    // Back to checkout with another dress, and fire again on the same yes.
    parkAtCheckout(shop);
    const again = session.fire(PLACE_ORDER, { source: 'agent', askId: asked['askId'] as string });

    expect(again.ok).toBe(false);
    expect((again as { reason: string }).reason).toBe('APPROVAL_SPENT');
    expect(shop.state.orders).toHaveLength(1);
  });
});

describe('what the gate does NOT reach, said out loud', () => {
  it('never holds a fire stamped as the app or the person — that motion really happened', async () => {
    const { shop, session } = appAtCheckout(true);

    expect(session.requiresHumanApprovalFrom('agent')).toBe(true);
    expect(session.requiresHumanApprovalFrom('user')).toBe(false);
    expect(session.fire(PLACE_ORDER, { source: 'user' }).ok).toBe(true);
    await settle();
    expect(shop.state.orders).toHaveLength(1);
  });

  it('is not crossed at all by an agent driving the rendered UI — the DOM and AX baselines', () => {
    // Those baselines call the app's own methods through the rendered page, the
    // same call a human's click makes. No session, no principal, nothing to gate:
    // the library cannot refuse what never reaches it. Stated as a test so the
    // boundary is a checked fact rather than a paragraph someone has to find.
    const { shop, session } = appAtCheckout(true);

    shop.placeOrder();

    expect(shop.state.orders).toHaveLength(1);
    expect(session.asks()).toHaveLength(0);
  });
});
