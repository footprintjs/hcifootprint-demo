/** When a yes has led to an order and the reply of the model does not name it, the reply tells of it all the same. Through the real server. */
import { describe, expect, it } from 'vitest';
import { createPlaced } from '../src/web/placed.js';
import { atTheCheckout, PURCHASE, say } from './at-the-checkout.js';
import { NO_CREDIT } from './stand-in.js';

type Shop = Awaited<ReturnType<typeof atTheCheckout>>;
async function sayYes({ answerTo }: Shop) {
  const { id } = await answerTo('/api/chat', { message: 'Order it.' });
  return answerTo('/api/confirm', { approved: true, id });
}
const reply = (text: string) => ({ type: 'reply', text }) as const;

describe('after a yes the reply says that the order is placed', () => {
  it('at the limit, and says it once', async () => {
    const shop = await atTheCheckout('list', PURCHASE.list.before, { MOST_DOLLARS: '0.000001' }); // that is enough for two answers
    const text = 'I have stopped: the limit of 0.000001 dollars is reached.';
    expect(await sayYes(shop)).toEqual(reply(`Order ord-1 is placed ($120). ${text}`));
    expect(await shop.answerTo('/api/chat', { message: 'And now?' })).toEqual(reply(text));
  }, 30_000);

  const creditError = { error: expect.stringMatching(/^Order ord-1 is placed \(\$120\)\. .*credit balance is too low/) };
  it.each([
    ['on an error, on the one list', 'list', NO_CREDIT, creditError],
    ['on an error, with a tool for each skill', 'direct', NO_CREDIT, creditError],
    ['without an answer of the model, on the one list', 'list', say(''), reply('Order ord-1 is placed ($120). The model has given no answer.')],
    ['without an answer of the model, with a tool for each skill', 'direct', say(''), reply('Order ord-1 is placed ($120).')],
    ['when the model speaks of something else', 'list', say('Anything else?'), reply('Order ord-1 is placed ($120). Anything else?')],
    ['but not twice, when the model names it', 'direct', say('Your order is **ORD-1**.'), reply('Your order is **ORD-1**.')],
  ] as const)('%s', async (_when, mode, end, told) => {
    const { before, after } = PURCHASE[mode];
    expect(await sayYes(await atTheCheckout(mode, [...before, ...after, end]))).toEqual(told);
  }, 30_000);

  it('at "Stop!" on the one list', async () => {
    let askAgain = () => {};
    const askedAgain = new Promise<void>((resolve) => { askAgain = resolve; });
    let stopped: Promise<unknown> | undefined;
    const lastWords = async () => ((stopped = shop.answerTo('/api/chat', { message: 'Stop!' })), await askedAgain, say('It is ordered.'));
    const shop = await atTheCheckout('list', [...PURCHASE.list.before, lastWords, async () => (askAgain(), say('All right.'))]);
    expect(await sayYes(shop)).toEqual(reply('Order ord-1 is placed ($120). I have stopped here.'));
    expect(await stopped).toEqual(reply('All right.'));
  }, 30_000);

  it('at "Stop!" with a tool for each skill, where the model works on and only that message ends', async () => {
    let stopped: unknown;
    const { before, after } = PURCHASE.direct;
    const shop = await atTheCheckout('direct', [...before, ...after, async () => ((stopped = await shop.answerTo('/api/chat', { message: 'Stop!' })), say('It is ordered.'))]);
    expect(await sayYes(shop)).toEqual(reply('It is ordered.'));
    expect(stopped).toEqual({ error: expect.stringMatching(/^Order ord-1 is placed \(\$120\)\. /) });
  }, 30_000);

  it('for each order, when the model has asked for another one meanwhile', async () => {
    const [look, ask] = PURCHASE.list.before;
    const shop = await atTheCheckout('list', [look!, ask!, async () => (await shop.toTheCheckout(), look!), ask!, NO_CREDIT]);
    const { id } = await sayYes(shop);
    expect(await shop.answerTo('/api/confirm', { approved: true, id })).toEqual({ error: expect.stringMatching(/^Order ord-1 is placed \(\$120\)\. Order ord-2 is placed \(\$120\)\. /) });
  }, 30_000);

  it.each([
    ['writes something in place of an answer', '/api/chat', { message: 'No more, please.' }],
    ['says no to it', '/api/confirm', { approved: false }],
  ] as const)('also when the model has asked the next question first, and the person %s', async (_what, path, answer) => {
    const [look, ask] = PURCHASE.list.before;
    const shop = await atTheCheckout('list', [look!, ask!, async () => (await shop.toTheCheckout(), look!), ask!, say('As you wish.')]);
    const { id } = await sayYes(shop); // of the next question
    expect(id).toEqual(expect.any(String));
    expect(await shop.answerTo(path, { ...answer, id })).toEqual(reply('Order ord-1 is placed ($120). As you wish.'));
  }, 30_000);

  it('but not after a no, when the person places it on the page', async () => {
    const shop = await atTheCheckout('list', [...PURCHASE.list.before, async () => (await shop.answerTo('/api/app', { method: 'placeOrder' }), say(''))]);
    const { id } = await shop.answerTo('/api/chat', { message: 'Order it.' });
    expect(await shop.answerTo('/api/confirm', { approved: false, id })).toEqual(reply('The model has given no answer.'));
    expect((await shop.answerTo('/api/view'))['orders']).toHaveLength(1);
  }, 30_000);

  it.each(['list', 'direct'] as const)('but not of one that the person has placed on the page, when the yes has ordered nothing (%s)', async (mode) => {
    const shop = await atTheCheckout(mode, [...PURCHASE[mode].before, async () => (await shop.answerTo('/api/app', { method: 'placeOrder' }), say('As you wish.'))]);
    const { id } = await shop.answerTo('/api/chat', { message: 'Order it.' });
    await shop.toTheCheckout(); // with one more dress, so on the one list this yes counts no longer
    expect(await shop.answerTo('/api/confirm', { approved: true, id })).toEqual(reply('As you wish.'));
    expect((await shop.answerTo('/api/view'))['orders']).toHaveLength(1);
  }, 30_000);

  it('but not in a fresh session, where that order is gone', async () => {
    const shop = await atTheCheckout('list', [...PURCHASE.list.before, async () => (await shop.answerTo('/api/reset', {}), say('It is ordered.'))]);
    expect(await sayYes(shop)).toEqual(reply('I have stopped here.'));
  }, 30_000);
});

it('tells of the orders that a yes has led to and the reply does not name, and of each only once', () => {
  const orders = [{ id: 'ord-1', total: 1 }]; // the person has placed it on the page
  const placed = createPlaced(() => orders);
  expect(placed.toldIn(reply('Hello.'))).toEqual(reply('Hello.'));
  placed.yes();
  for (let i = 2; i <= 11; i++) orders.push({ id: `ord-${i}`, total: i });
  placed.byPerson(orders.at(-1)!); // this one too, meanwhile
  expect(placed.toldIn(reply('Here are ord-2 to ord-9, and ord-3, ord-4, ord-5, ord-6, ord-7, ord-8.'))).toEqual(
    reply('Order ord-10 is placed ($10). Here are ord-2 to ord-9, and ord-3, ord-4, ord-5, ord-6, ord-7, ord-8.'),
  );
  expect(placed.toldIn(reply('Not sure.'))).toEqual(reply('Not sure.'));
});

it('takes the name of one order not for the one of another', () => {
  const orders: { id: string; total: number }[] = [];
  const placed = createPlaced(() => orders);
  placed.yes();
  orders.push({ id: 'ord-1', total: 1 });
  expect(placed.toldIn(reply('Do you mean ord-10, or word-1?'))).toEqual(reply('Order ord-1 is placed ($1). Do you mean ord-10, or word-1?'));
});
