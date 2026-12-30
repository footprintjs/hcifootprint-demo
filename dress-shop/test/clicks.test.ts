/** A person's press is noted, and never changed or held back by that. */
import { describe, expect, it } from 'vitest';
import { connectShop } from '../src/agent-layer/connect.js';
import { openOneList } from '../src/agent-layer/one-list.js';
import { DressShop } from '../src/app/shop.js';
import { notePress } from '../src/web/clicks.js';

/** All buttons of the page, in the order of a purchase. The last one is pressed when there is nothing to pay for. */
const PRESSES: readonly [method: string, press: (shop: DressShop) => unknown, args?: Record<string, unknown>][] = [
  ['browseCatalog', (shop) => shop.browseCatalog()],
  ['search', (shop) => shop.search('red'), { query: 'red' }],
  ['filterByColor', (shop) => shop.filterByColor('red'), { color: 'red' }],
  ['openDress', (shop) => shop.openDress('d3'), { dressId: 'd3' }],
  ['addToCart', (shop) => shop.addToCart()],
  ['navigate', (shop) => shop.navigate('cart'), { page: 'cart' }],
  ['checkout', (shop) => shop.checkout()],
  ['placeOrder', (shop) => shop.placeOrder()],
  ['navigate', (shop) => shop.navigate('orders'), { page: 'orders' }],
  ['checkOrderStatus', (shop) => shop.checkOrderStatus('ord-1'), { orderId: 'ord-1' }],
  ['navigate', (shop) => shop.navigate('home'), { page: 'home' }],
  ['checkout', (shop) => shop.checkout()],
];

const tried = (press: () => unknown) => {
  try {
    press();
    return 'done';
  } catch (error) {
    return (error as Error).message;
  }
};

describe("a person's press beside the one list", () => {
  it('does what it does without the list, in the same moment', () => {
    const [plain, noted] = [new DressShop(), new DressShop()];
    const session = connectShop(noted);
    openOneList(noted, session, async () => false);
    for (const [method, press, args] of PRESSES) {
      notePress(session, method, args);
      expect([method, tried(() => press(noted))]).toEqual([method, tried(() => press(plain))]);
      expect(noted.state).toEqual(plain.state);
    }
    expect(noted.state.orders).toHaveLength(1);
  });

  it('is over in the list when it changes nothing, too', async () => {
    const shop = new DressShop();
    const session = connectShop(shop);
    const { trail } = openOneList(shop, session, async () => false);
    shop.browseCatalog();
    for (const query of ['red', 'red', 'nothing like that', 'nothing like that']) {
      notePress(session, 'search', { query });
      shop.search(query);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(trail.steps().flatMap(({ by, ended }) => (by.kind === 'user' ? [ended] : []))).toEqual(['done', 'done', 'done', 'done']);
  });

  it.each<[button: string, method: string, press: (shop: DressShop) => unknown, args?: Record<string, unknown>]>([
    ['the tab Home', 'navigate', (shop) => shop.navigate('home'), { page: 'home' }],
    ['"Back"', 'navigate', (shop) => shop.navigate('catalog'), { page: 'catalog' }],
    ['the tab Catalog', 'browseCatalog', (shop) => shop.browseCatalog()],
  ])('stands there as the one of a person also when it only leads to a page: %s', async (_button, method, press, args) => {
    const shop = new DressShop();
    const session = connectShop(shop);
    const { trail } = openOneList(shop, session, async () => false);
    shop.navigate('cart');
    const before = trail.steps().length;
    for (let times = 0; times < 2; times += 1) {
      notePress(session, method, args);
      press(shop);
    }
    expect(trail.steps().slice(before).map(({ by, ended }) => [by.kind, ended])).toEqual([['user', 'done']]); // the second time leads nowhere
    expect(trail.state()).toMatchObject({ youAreOn: shop.state.page });
  });

  it('leaves no refusal among the gaps of the shop, from whichever page a tab is pressed', () => {
    const shop = new DressShop();
    const session = connectShop(shop);
    for (const from of ['home', 'catalog', 'product', 'cart', 'checkout', 'orders'] as const) {
      for (const to of ['home', 'cart', 'orders', undefined] as const) {
        shop.navigate(from);
        if (to === undefined) {
          notePress(session, 'browseCatalog');
          shop.browseCatalog();
        } else {
          notePress(session, 'navigate', { page: to });
          shop.navigate(to);
        }
        expect([from, to, session.node]).toEqual([from, to, shop.state.page]);
      }
    }
    expect(session.gaps().filter(({ kind }) => kind === 'fire-rejected')).toEqual([]);
  });

  it('stands in the list as the one of a person, and runs once', async () => {
    const [plain, shop] = [new DressShop(), new DressShop()];
    const session = connectShop(shop);
    const { trail } = openOneList(shop, session, async () => false);
    for (const [method, press, args] of PRESSES.slice(0, 10)) {
      notePress(session, method, args);
      press(shop);
      press(plain);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(shop.state).toEqual(plain.state);
    }
    const pressed = trail.steps().filter(({ by }) => by.kind === 'user');
    expect(pressed.map(({ action, ended }) => `${action} ${ended}`)).toEqual([
      'home.browse-dresses done',
      'catalog.search-dresses done',
      'catalog.filter-by-color done',
      'catalog.view-dress done',
      'product.add-to-cart done',
      'go-to-cart done',
      'cart.proceed-to-checkout done',
      'checkout.place-order done',
      'view-orders done',
      'orders.check-order-status done',
    ]);
  });
});
