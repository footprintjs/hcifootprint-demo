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

export function notePress(session: InteractionSession, method: string, args: Readonly<Record<string, unknown>> = {}): void {
  const { page, ...payload } = args;
  const action = method === 'navigate' ? TAB[String(page)] : ACTION[method];
  if (action === undefined) return;
  // `invoke: false`: the session writes down the press and runs nothing.
  session.fire(action, { source: 'user', invoke: false, ...(Object.keys(payload).length > 0 && { payload }) });
}
