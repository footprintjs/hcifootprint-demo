/**
 * THE ADAPTER — the whole recipe for making an existing app agent-operable,
 * in one file the app never imports.
 *
 * `DressShop` (src/app/shop.ts) is plain application logic: a store, a
 * router, handler methods. It knows nothing about agents, and after this
 * file it still doesn't — the adapter closes over the live instance and
 * binds its EXISTING handlers through hcifootprint's action protocol:
 *
 *   1. `defineAction`  — what the capability IS (contract, owner, kinds)
 *   2. `connectAction` — where it lives right now (this shop, this node)
 *   3. `declareSurface`— which page can collect/show which kinds
 *
 * Everything the agent later receives (offers, refusals, manifests,
 * requests) is derived from these declarations — declared, never inferred.
 */
import { connectAction, createActionRuntime, defineAction } from 'hcifootprint';
import type { ActionRuntime } from 'hcifootprint';
import type { DressShop } from '../app/shop.js';
import type { Dress } from '../app/data.js';
import type { Order } from '../app/shop.js';
import { SHOP_KINDS } from './kinds.js';

/** Duck-typed input contract: one non-empty string payload. The library
 *  only asks for `.safeParse` (zod-shaped), so a demo can hand-roll it. */
const nonEmptyString = {
  safeParse: (value: unknown) =>
    typeof value === 'string' && value.trim().length > 0
      ? ({ success: true as const, data: value })
      : ({
          success: false as const,
          error: new Error('expected a non-empty string'),
        }),
};

export interface BoundShop {
  readonly runtime: ActionRuntime;
  readonly actions: ReturnType<typeof defineShopActions>;
  /** Retire every page surface (used by tests; a real app calls these on unmount). */
  retireSurfaces(): void;
}

/** The action contracts — separate from connection so the same definitions
 *  could bind to a second shop instance (or a test double) unchanged. */
export function defineShopActions(shop: DressShop) {
  return {
    browse: defineAction('shop.browse-catalog', {
      does: 'Open the catalog page',
      invocation: 'inputless',
      mutate: () => shop.browseCatalog(),
    }),
    search: defineAction('shop.search', {
      does: 'Search the catalog by words or color',
      invocation: 'scalar',
      inputSchema: nonEmptyString,
      needs: { query: { kind: 'dress.query' } },
      produces: { kind: 'dress.list' },
      mutate: (query: string): Dress[] => shop.search(query),
    }),
    filterByColor: defineAction('shop.filter-by-color', {
      does: 'Narrow the current results to one color',
      invocation: 'scalar',
      inputSchema: nonEmptyString,
      needs: { color: { kind: 'dress.color' } },
      produces: { kind: 'dress.list' },
      mutate: (color: string): Dress[] => shop.filterByColor(color),
    }),
    openDress: defineAction('shop.open-dress', {
      does: 'Open one dress by its catalog id',
      invocation: 'scalar',
      inputSchema: nonEmptyString,
      needs: { dressId: { kind: 'dress.id' } },
      mutate: (dressId: string) => shop.openDress(dressId),
    }),
    addToCart: defineAction('shop.add-to-cart', {
      does: 'Add the open dress to the cart',
      invocation: 'inputless',
      mutate: () => shop.addToCart(),
    }),
    checkout: defineAction('shop.proceed-to-checkout', {
      does: 'Go to checkout with the current cart',
      invocation: 'inputless',
      mutate: () => shop.checkout(),
    }),
    // The money step is a HUMAN decision by declaration. An agent's walk
    // that pre-plans it is refused at ADMISSION — before anything runs —
    // which is the whole point of declaring ownership instead of hoping.
    placeOrder: defineAction('shop.place-order', {
      does: 'Place the order for everything in the cart',
      invocation: 'inputless',
      principal: { decisionOwner: 'human' },
      mutate: (): Order => shop.placeOrder(),
    }),
    orderStatus: defineAction('shop.check-order-status', {
      does: 'Look up the status of one order',
      invocation: 'scalar',
      inputSchema: nonEmptyString,
      needs: { orderId: { kind: 'order.id' } },
      produces: { kind: 'order.status' },
      mutate: (orderId: string): string => shop.checkOrderStatus(orderId),
    }),
  };
}

/** Bind one live shop: mount the vocabulary, connect every handler, declare
 *  what each page can collect and show. */
export function bindShopActions(shop: DressShop): BoundShop {
  const runtime = createActionRuntime({ kinds: SHOP_KINDS });
  const actions = defineShopActions(shop);

  connectAction(runtime, actions.browse, { node: 'catalog' });
  connectAction(runtime, actions.search, { node: 'catalog' });
  connectAction(runtime, actions.filterByColor, { node: 'catalog' });
  connectAction(runtime, actions.openDress, { node: 'product' });
  connectAction(runtime, actions.addToCart, { node: 'product' });
  connectAction(runtime, actions.checkout, { node: 'cart' });
  connectAction(runtime, actions.placeOrder, { node: 'checkout' });
  connectAction(runtime, actions.orderStatus, { node: 'orders' });

  // Surfaces: which PAGE can put a question of which KIND in front of a
  // person, and which kinds it can show. requestInput() routes by these —
  // and a kind nothing collects becomes a counted gap, never a blocker.
  const surfaces = [
    runtime.declareSurface({
      surface: 'catalog.search',
      node: 'catalog',
      collects: ['dress.query', 'dress.color'],
      shows: ['dress.list'],
    }),
    runtime.declareSurface({
      surface: 'product.detail',
      node: 'product',
      collects: ['dress.id'],
      shows: ['dress'],
    }),
    runtime.declareSurface({
      surface: 'checkout.size-picker',
      node: 'checkout',
      collects: ['dress.size'],
      shows: ['order'],
    }),
    runtime.declareSurface({
      surface: 'orders.status',
      node: 'orders',
      collects: ['order.id'],
      shows: ['order.status'],
    }),
  ];

  return {
    runtime,
    actions,
    retireSurfaces: () => surfaces.forEach((surface) => surface.retire()),
  };
}
