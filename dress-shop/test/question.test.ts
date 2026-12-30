/** A yes counts for the question that the person has read, and for no other one. In all modes, through the real server. */
import { describe, expect, it } from 'vitest';
import { createQuestions } from '../src/web/question.js';
import { atTheCheckout, MAY_I, ORDER, PURCHASE, say } from './at-the-checkout.js';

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
  /** At the end: what the person reads after the yes, and how many orders there are. The second stand-in only asks, and orders nothing itself. */
  it.each([
    ['on the one list', 'list', 'Order ord-1 is placed ($120). Thank you.', 1],
    ['with a tool for each skill', 'direct', 'Thank you.', 0],
  ] as const)('takes a yes for the question that is open, and for no other: %s', async (_way, mode, told, orders) => {
    const { before: asks } = PURCHASE[mode];
    const { model, answerTo } = await atTheCheckout(mode, [...asks, ...asks, say('Thank you.')]);
    const first = await answerTo('/api/chat', { message: 'Order it.' });
    const second = await answerTo('/api/chat', { message: 'Wait a moment. Now order it.' });
    expect(second).toEqual({ ...first, type: 'confirm', id: expect.any(String) }); // the same words
    const before = model.count();
    expect(await answerTo('/api/confirm', { approved: true, id: first['id'] })).toEqual(second); // it still stands in another tab
    expect(await answerTo('/api/confirm', { approved: true })).toEqual(second);
    expect(model.count()).toBe(before);

    expect(await answerTo('/api/confirm', { approved: true, id: second['id'] })).toEqual({ type: 'reply', text: told });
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
    expect(await shop.answerTo('/api/confirm', { approved: true, id })).toEqual({ type: 'reply', text: 'Order ord-1 is placed ($120). Thank you.' });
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
    expect(await shop.answerTo('/api/confirm', { approved: true, id: second['id'] })).toEqual({ type: 'reply', text: 'Order ord-1 is placed ($120). It is ordered.' });
    expect((await shop.answerTo('/api/view'))['orders']).toHaveLength(1);
  }, 30_000);
});
