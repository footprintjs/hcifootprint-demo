/**
 * THE INTEGRATION — every line in this repo that touches HCIFootprint lives in
 * this file and graph.ts. The application (src/app/) is not modified at all;
 * the layer attaches through the three wires any app already exposes:
 *
 *   wire 1  store subscription  →  session.updateState(delta)          (the tap)
 *   wire 2  router events       →  session.sync + registerToolGroup    (cursor + mount/unmount)
 *   wire 3  existing handlers   →  registered by REFERENCE             (fire() executes them)
 *
 * Registration is HANDLE-based: registerToolGroup returns a handle we hold and
 * unregister() when the page changes — no group name to invent.
 */
import type {
  ActionGroupHandle,
  ActionHandler,
  HumanApprovalPolicy,
  InteractionSession,
} from 'hcifootprint';
import type { DressShop, Page, ShopState } from '../app/shop.js';
import { dressShopGraph } from './graph.js';

/** The lean projection the agent layer watches — flat keys the guards can read. */
export function project(state: Readonly<ShopState>): Record<string, unknown> {
  return {
    resultIds: state.results.map((d) => d.id),
    resultCount: state.results.length,
    // Runtime DATA (may contain user-generated text) — never becomes planner instructions:
    resultNames: state.results.map((d) => d.name),
    activeColor: state.activeColor ?? '',
    selectedDressId: state.selectedDress?.id ?? '',
    selectedDressName: state.selectedDress?.name ?? '',
    cartIds: state.cart.map((d) => d.id),
    cartCount: state.cart.length,
    orderCount: state.orders.length,
    lastOrderId: state.lastOrder?.id ?? '',
    orderStatusMessage: state.orderStatusMessage ?? '',
  };
}

/** Which of the app's EXISTING handlers is live on which page (mirrors what is rendered). */
function pageTools(shop: DressShop): Record<Page, Record<string, ActionHandler>> {
  return {
    home: {
      'browse-dresses': () => shop.browseCatalog(),
      'view-orders': () => shop.openOrders(),
    },
    catalog: {
      'search-dresses': (payload) => shop.search((payload as { query: string }).query),
      'filter-by-color': (payload) => shop.filterByColor((payload as { color: string }).color),
      'view-dress': (payload) => shop.openDress((payload as { dressId: string }).dressId),
      'go-to-cart': () => shop.openCart(),
      'view-orders': () => shop.openOrders(),
    },
    product: {
      'add-to-cart': () => shop.addToCart(),
      'go-to-cart': () => shop.openCart(),
    },
    cart: {
      'proceed-to-checkout': () => shop.checkout(),
      'view-orders': () => shop.openOrders(),
    },
    checkout: {
      'place-order': () => shop.placeOrder(),
      'view-orders': () => shop.openOrders(),
    },
    orders: {
      'check-order-status': (payload) => shop.checkOrderStatus((payload as { orderId: string }).orderId),
    },
  };
}

/**
 * The DRIFT SEAMS — the three ways this repo's mutation corpus (bench/drift/)
 * makes the app disagree with the graph, without editing the app itself. They
 * are inert by default: omit `mutation` and this is the shipped wiring.
 *
 * They live here, on the one wiring, rather than in a bench-side copy of it, so
 * a mutant is provably "the real integration minus one thing" — a second copy
 * would drift from production and quietly measure the wrong app.
 */
export interface ConnectMutation {
  /** Swap the DECLARED graph (a mutated declaration). Default: dressShopGraph(). */
  readonly graph?: ReturnType<typeof dressShopGraph>;
  /** Handler ids the app no longer wires — the control is declared but dead. */
  readonly omitHandlers?: readonly string[];
  /** Replace a handler with a different implementation (right keys, wrong values). */
  readonly overrideHandlers?: Readonly<Record<string, ActionHandler>>;
  /**
   * Pages the app no longer renders: navigation there is never confirmed to the
   * session (no sync) and nothing mounts — the route 404s while the graph still
   * routes to it. A fire that claims the hop keeps `arrival: 'claimed'` forever.
   */
  readonly blockPages?: readonly Page[];
}

export interface ConnectOptions {
  onWarn?: (m: string) => void;
  /** Drift injection for the mutation corpus. Absent in every production path. */
  mutation?: ConnectMutation;
  /**
   * Bench seam: hands back a control over THIS wiring's page mount. The marker
   * ablation uses it to open and then close a real not-yet-mounted window (the
   * condition that makes the library answer STILL_MOUNTING) without faking a
   * refusal — the app's controls really are unregistered for that stretch.
   */
  onMountControl?: (control: MountControl) => void;
  /**
   * DECLARE THE HUMAN GATE ON THE SESSION, where every door has to cross it.
   *
   * The app has always had a confirm gate, and until now it was a property of
   * how the app was SERVED rather than of the app: `serveToAgent`'s
   * `confirmHighEffect` stops a high-effect step on the journey port, and
   * `createAssistant` keeps its own `approvals` set (src/chatbot/assistant.ts).
   * Both sit ABOVE `session.fire()`. Anything that holds the session and calls
   * `fire()` itself — a flat declared catalog, another MCP host, a script —
   * crosses neither, so `fire('checkout.place-order', { source: 'agent' })`
   * placed a real order with no approval asked for and none recorded.
   *
   * This option moves the gate INTO the session: with it on, `fire()` itself
   * refuses a high-effect agent fire that carries no pointer to an approval a
   * person recorded (`session.approveAsk`), and the refusal is the same in every
   * serving mode because the gate is not in any of them
   * (hcifootprint src/traverse/session.ts:2192, atom/types.ts:588).
   *
   * DEFAULT OFF, and that is a study decision rather than a recommendation. The
   * recorded pilot, scale and D2 arms all ran with the session ungated, and
   * flipping the default would silently change what those numbers mean. New
   * arms — and every approval-binding test — pass it explicitly. An app shipping
   * this for real should turn it on: see bench/BENCH-FINDINGS.md, finding 2.
   */
  requireHumanApproval?: boolean | HumanApprovalPolicy;
}

/** Open and close a real unmounted window on the current page. */
export interface MountControl {
  /** Release the current page's registration — the route is rendered, nothing is wired yet. */
  unmount(): void;
  /** Re-register the current page's handlers (the components finished mounting). */
  remount(): void;
  /** True while the current page has a live registration. */
  mounted(): boolean;
}

/** Attach the agent layer to a running shop. Purely additive — the shop never knows. */
export function connectShop(shop: DressShop, opts?: ConnectOptions): InteractionSession {
  const mutation = opts?.mutation;
  const graph = mutation?.graph ?? dressShopGraph();
  const session = graph.createSession({
    node: shop.state.page,
    state: project(shop.state),
    onWarn: opts?.onWarn,
    // Omitted entirely when absent: the library documents the option as
    // fail-closed and byte-identical when unset, and passing `undefined`
    // explicitly is a different statement from not passing it.
    ...(opts?.requireHumanApproval !== undefined
      ? { requireHumanApproval: opts.requireHumanApproval }
      : {}),
  });
  const tools = mutate(pageTools(shop), mutation);
  const blocked = new Set<Page>(mutation?.blockPages ?? []);

  // wire 1 — the tap
  shop.subscribe((next, previous) => {
    const delta = shallowDelta(project(previous), project(next));
    if (Object.keys(delta).length > 0) session.updateState(delta);
  });

  // wire 2 — the router. Release the old page's handle, move the cursor to the
  // new page, THEN register the new page's tools (so they land on the confirmed
  // page and are never treated as a foreign/dormant registration).
  let handle: ActionGroupHandle | null = null;
  const mount = (page: Page, isNavigation: boolean): void => {
    handle?.unregister();
    handle = null;
    if (blocked.has(page)) return; // the app renders nothing here: no arrival, no mounts
    if (isNavigation) session.sync(page);
    handle = session.registerActions(page, { handlers: tools[page] });
  };
  shop.onNavigate((page) => mount(page, true));
  mount(shop.state.page, false); // initial page — already the cursor, no sync

  opts?.onMountControl?.({
    unmount: () => {
      handle?.unregister();
      handle = null;
    },
    remount: () => {
      if (handle === null) mount(shop.state.page, false);
    },
    mounted: () => handle !== null,
  });

  return session;
}

/** Apply the handler-level drift seams to the real per-page handler table. */
function mutate(
  tools: Record<Page, Record<string, ActionHandler>>,
  mutation: ConnectMutation | undefined,
): Record<Page, Record<string, ActionHandler>> {
  if (!mutation?.omitHandlers && !mutation?.overrideHandlers) return tools;
  const omit = new Set(mutation.omitHandlers ?? []);
  const override = mutation.overrideHandlers ?? {};
  const out = {} as Record<Page, Record<string, ActionHandler>>;
  for (const [page, handlers] of Object.entries(tools) as [Page, Record<string, ActionHandler>][]) {
    const next: Record<string, ActionHandler> = {};
    for (const [id, handler] of Object.entries(handlers)) {
      if (omit.has(id) || omit.has(`${page}.${id}`)) continue;
      next[id] = override[`${page}.${id}`] ?? override[id] ?? handler;
    }
    out[page] = next;
  }
  return out;
}

function shallowDelta(
  previous: Record<string, unknown>,
  next: Record<string, unknown>,
): Record<string, unknown> {
  const delta: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(next)) {
    if (JSON.stringify(previous[key]) !== JSON.stringify(value)) delta[key] = value;
  }
  return delta;
}
