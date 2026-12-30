/**
 * Notes that a person has pressed a button. One job: say which action the button is.
 * The shop's own function runs right after it, whatever comes of the note, so a press is never held back.
 */
import type { InteractionSession } from 'hcifootprint';

const ACTION: Readonly<Record<string, string>> = {
  browseCatalog: 'home.browse-dresses',
  search: 'catalog.search-dresses',
  filterByColor: 'catalog.filter-by-color',
  openDress: 'catalog.view-dress',
  addToCart: 'product.add-to-cart',
  openCart: 'go-to-cart',
  checkout: 'cart.proceed-to-checkout',
  placeOrder: 'checkout.place-order',
  openOrders: 'view-orders',
  checkOrderStatus: 'orders.check-order-status',
};
/** The tabs above the page lead to a page by its name. */
const TAB: Readonly<Record<string, string>> = { cart: 'go-to-cart', orders: 'view-orders' };
/** This one leads to a page too, from wherever it is pressed. */
const PAGE: Readonly<Record<string, string>> = { browseCatalog: 'catalog' };

export function notePress(session: InteractionSession, method: string, args: Readonly<Record<string, unknown>> = {}): void {
  const { page = PAGE[method], ...payload } = args;
  const action = method === 'navigate' ? TAB[String(page)] : ACTION[method];
  // Asked first, and not tried out: what the session has to refuse is counted as a gap of the shop.
  if (action !== undefined && session.explain(action).offeredOnThisNode) {
    // `invoke: false`: the session writes down the press and runs nothing.
    session.fire(action, { source: 'user', invoke: false, ...(Object.keys(payload).length > 0 && { payload }) });
  } else if (page !== undefined) {
    // The map has no action for the tab Home, for "Back", and for the dresses from another page. This says who has gone there.
    session.sync(String(page), { principal: 'user' });
  }
}
