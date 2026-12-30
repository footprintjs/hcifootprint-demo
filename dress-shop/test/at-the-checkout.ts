/** The real shop with one dress at the checkout, and a model that plays its answers. For tests in which the person is asked for a yes. */
import { onTestFinished } from 'vitest';
import { startShop } from './real-shop.js';
import { openStandIn, type Block } from './stand-in.js';

const call = (name: string, input: object = {}): Block => ({ type: 'tool_use', name, input });
export const say = (text: string): Block => ({ type: 'text', text });

/** With a tool for each skill the model asks the person itself, and orders after a yes. */
export const act = (action: string, input?: object) => call('do_action', { action, ...(input && { input }) });
export const MAY_I = call('request_confirmation', { affordanceId: 'checkout.place-order', summary: 'Place the order?' });
export const ORDER = call('do_action', { action: 'checkout.place-order', confirm: true });

/** What the model does until the person is asked, and after a yes. On the one list the shop asks, and the yes itself places the order. */
export const PURCHASE = {
  list: { before: [call('look'), call('ask', { action: 'checkout.place-order', input: {} })], after: [] },
  direct: { before: [MAY_I], after: [ORDER] },
};

/** The shop and the model end with the test. */
export async function atTheCheckout(mode: keyof typeof PURCHASE, answers: Parameters<typeof openStandIn>[0], settings: Parameters<typeof startShop>[2] = {}) {
  const model = await openStandIn(answers);
  onTestFinished(model.close);
  const { port, stop } = await startShop(mode, model.url, settings);
  onTestFinished(stop);
  const url = `http://localhost:${port}`;
  const answerTo = async (path: string, body?: object) => {
    const response = await fetch(url + path, body && { method: 'POST', body: JSON.stringify(body) });
    return (await response.json()) as Record<string, unknown>;
  };
  const toTheCheckout = async () => {
    for (const [method, args] of [['browseCatalog'], ['openDress', { dressId: 'd3' }], ['addToCart'], ['openCart'], ['checkout']]) await answerTo('/api/app', { method, args });
  };
  await toTheCheckout();
  return { url, model, answerTo, toTheCheckout };
}
