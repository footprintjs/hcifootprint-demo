/** A yes counts for the question that the person has read, and for no other one. In all modes, through the real server. */
import { afterEach, describe, expect, it } from 'vitest';
import { createQuestions } from '../src/web/question.js';
import { startShop } from './real-shop.js';
import { openStandIn, type Block } from './stand-in.js';

describe('an answer to a question', () => {
  const PLACE = { type: 'confirm', question: { affordanceId: '', summary: 'Place the order?' } } as const;
  const NOTHING = { type: 'reply', text: 'Nothing was waiting for a yes.' };

  it('is for the last question, also when an earlier one had the same words', () => {
    const questions = createQuestions();
    const [first, second] = [questions.show(PLACE), questions.show(PLACE)] as { id: string }[];
    expect(first).toEqual({ ...second, id: expect.any(String) });
    expect(questions.take(first!.id)).toBe(second);
    expect(questions.take(undefined)).toBe(second);
    expect(questions.take(second!.id)).toBeUndefined();
  });

  it('counts once, and not after the person has written something in its place', () => {
    const questions = createQuestions();
    const { id } = questions.show(PLACE) as { id: string };
    expect(questions.take(id)).toBeUndefined();
    expect(questions.take(id)).toEqual(NOTHING);
    const later = questions.show(PLACE) as { id: string };
    questions.drop();
    expect(questions.take(later.id)).toEqual(NOTHING);
  });

  it('is still awaited when an answer of the model comes in between', () => {
    const questions = createQuestions();
    const { id } = questions.show(PLACE) as { id: string };
    expect(questions.show({ type: 'reply', text: 'I have stopped here.' })).toEqual({ type: 'reply', text: 'I have stopped here.' });
    expect(questions.take(id)).toBeUndefined();
  });
});

describe('the real server', () => {
  const call = (name: string, input: object = {}): Block => ({ type: 'tool_use', name, input });
  const say = (text: string): Block => ({ type: 'text', text });
  const MAY_I = call('request_confirmation', { affordanceId: 'checkout.place-order', summary: 'Place the order?' });
  const ORDER = call('do_action', { action: 'checkout.place-order', confirm: true });
  const open: (() => void)[] = [];
  afterEach(() => open.splice(0).forEach((close) => close()));

  /** The shop with one dress at the checkout, and a model that plays these answers. */
  async function atTheCheckout(mode: 'list' | 'direct', answers: Parameters<typeof openStandIn>[0]) {
    const model = await openStandIn(answers);
    open.push(model.close);
    const { port, stop } = await startShop(mode, model.url);
    open.push(stop);
    const answerTo = async (path: string, body?: object) => {
      const response = await fetch(`http://localhost:${port}${path}`, body && { method: 'POST', body: JSON.stringify(body) });
      return (await response.json()) as Record<string, unknown>;
    };
    const toTheCheckout = async () => {
      for (const [method, args] of [['browseCatalog'], ['openDress', { dressId: 'd3' }], ['addToCart'], ['openCart'], ['checkout']]) await answerTo('/api/app', { method, args });
    };
    await toTheCheckout();
    return { model, answerTo, toTheCheckout };
  }

  /** The last number: how many orders there are after the yes. The second stand-in only asks, and orders nothing itself. */
  it.each([
    ['on the one list', 'list', [call('look'), call('ask', { action: 'checkout.place-order', input: {} })], 1],
    ['with a tool for each skill', 'direct', [MAY_I], 0],
  ] as const)('takes a yes for the question that is open, and for no other: %s', async (_way, mode, asks, orders) => {
    const { model, answerTo } = await atTheCheckout(mode, [...asks, ...asks, say('Thank you.')]);
    const first = await answerTo('/api/chat', { message: 'Order it.' });
    const second = await answerTo('/api/chat', { message: 'Wait a moment. Now order it.' });
    expect(second).toEqual({ ...first, type: 'confirm', id: expect.any(String) }); // the same words
    const before = model.count();
    expect(await answerTo('/api/confirm', { approved: true, id: first['id'] })).toEqual(second); // it still stands in another tab
    expect(await answerTo('/api/confirm', { approved: true })).toEqual(second);
    expect(model.count()).toBe(before);

    expect(await answerTo('/api/confirm', { approved: true, id: second['id'] })).toEqual({ type: 'reply', text: 'Thank you.' });
    expect(await answerTo('/api/confirm', { approved: true, id: second['id'] })).toEqual({ type: 'reply', text: 'Nothing was waiting for a yes.' });
    expect((await answerTo('/api/view'))['orders']).toHaveLength(orders);
  }, 30_000);

  it('takes a no for a no with a tool for each skill too, also after a yes that the model has not used', async () => {
    const { model, answerTo } = await atTheCheckout('direct', [MAY_I, MAY_I, ORDER, say('I have not ordered it.')]);
    const first = await answerTo('/api/chat', { message: 'Order it.' });
    const second = await answerTo('/api/confirm', { approved: true, id: first['id'] });
    expect(await answerTo('/api/confirm', { approved: false, id: second['id'] })).toEqual({ type: 'reply', text: 'I have not ordered it.' });
    expect(model.count()).toBe(4);
    expect((await answerTo('/api/view'))['orders']).toEqual([]);
  }, 30_000);

  it('takes a yes that the model has not used for nothing that comes later, with a tool for each skill too', async () => {
    const { model, answerTo } = await atTheCheckout('direct', [MAY_I, say('One moment.'), ORDER, say('I have to ask you first.')]);
    const { id } = await answerTo('/api/chat', { message: 'Order it.' });
    expect(await answerTo('/api/confirm', { approved: true, id })).toEqual({ type: 'reply', text: 'One moment.' });
    expect(await answerTo('/api/chat', { message: 'What is in my cart?' })).toEqual({ type: 'reply', text: 'I have to ask you first.' });
    expect(model.count()).toBe(4);
    expect((await answerTo('/api/view'))['orders']).toEqual([]);
  }, 30_000);

  it('takes one yes for one order with a tool for each skill too, also when the person fills the cart again meanwhile', async () => {
    const shop = await atTheCheckout('direct', [MAY_I, ORDER, async () => (await shop.toTheCheckout(), ORDER), say('Thank you.')]);
    const { id } = await shop.answerTo('/api/chat', { message: 'Order it.' });
    expect(await shop.answerTo('/api/confirm', { approved: true, id })).toEqual({ type: 'reply', text: 'Thank you.' });
    expect(await shop.answerTo('/api/view')).toMatchObject({ orders: [{ total: 120 }], cart: [{ price: 120 }] });
  }, 30_000);

  it('takes a yes back when the person writes "Stop!" before the model has used it, with a tool for each skill too', async () => {
    let stopped: Record<string, unknown> = {};
    const shop = await atTheCheckout('direct', [MAY_I, async () => ((stopped = await shop.answerTo('/api/chat', { message: 'Stop!' })), ORDER), MAY_I, ORDER, say('It is ordered.')]);
    const first = await shop.answerTo('/api/chat', { message: 'Order it.' });
    const second = await shop.answerTo('/api/confirm', { approved: true, id: first['id'] });
    expect(stopped).toHaveProperty('error'); // the model is still at work, so nobody answers that message
    expect(second).toEqual({ ...first, id: expect.any(String) }); // the model has to ask once more
    expect((await shop.answerTo('/api/view'))['orders']).toEqual([]);
    expect(await shop.answerTo('/api/confirm', { approved: true, id: second['id'] })).toEqual({ type: 'reply', text: 'It is ordered.' });
    expect((await shop.answerTo('/api/view'))['orders']).toHaveLength(1);
  }, 30_000);
});
