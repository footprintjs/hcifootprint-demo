/** The shop on the one list, with a stand-in for the model. The shop itself is the untouched one. */
import { mock, type LLMRequest } from 'agentfootprint/providers';
import { describe, expect, it } from 'vitest';
import { connectShop } from '../src/agent-layer/connect.js';
import { openOneList } from '../src/agent-layer/one-list.js';
import { DressShop } from '../src/app/shop.js';
import { createListAssistant } from '../src/chatbot/list-assistant.js';

type Call = { name: string; args: Record<string, unknown> };
type Step = Call | string | Error | { content: string; stopReason: string };

/** As Claude does, it takes no talk in which a call has no answer. */
function refuseOpenCalls(messages: LLMRequest['messages']) {
  const answered = new Set(messages.map(({ toolCallId }) => toolCallId));
  const open = messages.flatMap(({ toolCalls = [] }) => toolCalls).filter(({ id }) => !answered.has(id));
  if (open.length > 0) throw new Error(`no answer for ${open.map(({ id }) => id).join(', ')}`);
}

/** Plays the steps one after another, and keeps what the model has been sent. */
function standIn(steps: Step[]) {
  const sent: LLMRequest['messages'][] = [];
  const provider = mock({
    respond: ({ messages }) => {
      refuseOpenCalls(messages);
      sent.push(messages);
      const step = steps.shift()!;
      if (step instanceof Error) throw step;
      return typeof step === 'string' || 'content' in step ? step : { toolCalls: [{ id: `call-${sent.length}`, ...step }], stopReason: 'tool_use' };
    },
  });
  return { sent, provider };
}

const look = (about?: string): Call => ({ name: 'look', args: about ? { about, input: {} } : {} });
const ask = (action: string, payload?: object): Call => ({ name: 'ask', args: { action, input: payload ? { payload } : {} } });

function openShop(steps: Step[]) {
  const shop = new DressShop();
  const session = connectShop(shop);
  const { sent, provider } = standIn(steps);
  const assistant = createListAssistant((askPerson) => openOneList(shop, session, askPerson), provider);
  return { shop, sent, assistant, lastAnswer: () => JSON.parse(sent.at(-1)!.at(-1)!.content) };
}

const TO_CHECKOUT: Step[] = [
  look(),
  ask('home.browse-dresses'),
  ask('catalog.search-dresses', { query: 'floral' }),
  look('shop.dresses'),
  ask('catalog.view-dress', { dressId: 'd3' }),
  ask('product.add-to-cart'),
  ask('go-to-cart'),
  ask('cart.proceed-to-checkout'),
];
const PURCHASE: Step[] = [...TO_CHECKOUT, ask('checkout.place-order')];
const QUESTION = 'Place the order for everything in the cart (1 item, $120)';
/** Behind the first dress, back to the others, and to the checkout once more. */
const A_SECOND_ONE: Step[] = [
  ask('shop.back-to-dresses'),
  ask('catalog.search-dresses', { query: 'silk' }),
  ask('catalog.view-dress', { dressId: 'd2' }),
  ask('product.add-to-cart'),
  ask('go-to-cart'),
  ask('cart.proceed-to-checkout'),
];
const QUESTION_FOR_BOTH = 'Place the order for everything in the cart (2 items, $369)';

describe('the shop on the one list', () => {
  it('buys a dress, and asks the person before the order', async () => {
    const { shop, sent, assistant, lastAnswer } = openShop([...PURCHASE, 'Your dress is ordered.']);
    const first = await assistant.send('Buy me the floral dress.');
    expect(first).toEqual({ type: 'confirm', question: { affordanceId: '', summary: QUESTION } });
    expect(shop.state.lastOrder).toBeNull();
    expect(assistant.awaitingConfirmation).toBe(true);

    expect(await assistant.confirm(true, QUESTION)).toEqual({ type: 'reply', text: 'Your dress is ordered.' });
    expect(shop.state.lastOrder?.total).toBe(120);
    expect(lastAnswer().ended).toBe('done');
    expect(sent[4]!.at(-1)!.content).toContain('"price":120');
  });

  it.each([
    ['the same search', ask('catalog.search-dresses', { query: 'floral' })],
    ['the same dress', ask('catalog.view-dress', { dressId: 'd3' })],
  ])('gives the agent an answer when nothing changes, as the person has done it before: %s', async (_what, again) => {
    const { shop, assistant, lastAnswer } = openShop([look(), again, 'It is there already.']);
    shop.browseCatalog();
    shop.search('floral');
    shop.openDress('d3');
    shop.navigate('catalog');
    expect(await assistant.send('Do it once more.')).toEqual({ type: 'reply', text: 'It is there already.' });
    expect(lastAnswer().ended).toBe('done');
    expect(assistant.trail.steps().at(-1)).toMatchObject({ by: { kind: 'agent' }, ended: 'done' });
  });

  it('gives a step the same name as the call of the model that asked for it', async () => {
    const { assistant } = openShop([look(), ask('home.browse-dresses'), 'Here they are.']);
    await assistant.send('Show me your dresses.');
    expect(assistant.trail.steps().at(-1)).toMatchObject({ action: 'home.browse-dresses', by: { kind: 'agent', call: 'call-2' } });
  });

  it('shows the debugger what the model has chosen since the last message', async () => {
    const { assistant } = openShop([look(), 'You are at the door.', look(), ask('home.browse-dresses'), 'Here they are.']);
    await assistant.send('Where am I?');
    await assistant.send('Show me your dresses.');
    const { task, steps } = await assistant.trace();
    expect(task).toBe('Show me your dresses.');
    expect(steps.flatMap((step) => (step.kind === 'return' ? [step.output['ended']] : []))).toEqual([undefined, 'done']);
    expect(steps.flatMap((step) => (step.kind === 'ask' ? [step.input] : []))).toEqual([look().args, ask('home.browse-dresses').args]);
  });

  it('places one order when the person orders on the page, and then says yes to the question of the agent', async () => {
    const { shop, assistant, lastAnswer } = openShop([...PURCHASE, 'You have ordered it yourself.']);
    await assistant.send('Buy me the floral dress.');
    shop.placeOrder();
    await assistant.confirm(true, QUESTION);
    expect(lastAnswer().refused).toBe('gone on');
    expect(shop.state.orders).toHaveLength(1);
  });

  it('orders nothing when the cart holds more than the question has said', async () => {
    const { shop, assistant, lastAnswer } = openShop([...PURCHASE, 'There is more in your cart now.']);
    await assistant.send('Buy me the floral dress.');
    shop.addToCart();
    await assistant.confirm(true, QUESTION);
    expect(shop.state.orders).toEqual([]);
    expect(lastAnswer().refused).toBe('gone on');
  });

  it('finds the way back to the dresses, for a second one in the same order', async () => {
    const { assistant } = openShop([...TO_CHECKOUT, ...A_SECOND_ONE, ask('checkout.place-order'), 'Both are ordered.']);
    const asked = await assistant.send('Buy me the floral dress and the silk gown, in one order.');
    expect(asked).toMatchObject({ question: { summary: QUESTION_FOR_BOTH } });
  });

  it('takes a yes only for the question that the person has read', async () => {
    const { shop, assistant } = openShop([...PURCHASE, look(), ...A_SECOND_ONE, ask('checkout.place-order'), 'Both are ordered.']);
    await assistant.send('Buy me the floral dress.');
    const forBoth = await assistant.send('Wait, add the silk gown too.');
    expect(forBoth).toMatchObject({ type: 'confirm', question: { summary: QUESTION_FOR_BOTH } });
    expect(await assistant.confirm(true, QUESTION)).toEqual(forBoth); // the old question still stands on another tab
    expect(shop.state.orders).toEqual([]);
    expect(await assistant.confirm(true, QUESTION_FOR_BOTH)).toEqual({ type: 'reply', text: 'Both are ordered.' });
    expect(shop.state.orders.map(({ total }) => total)).toEqual([369]);
  });

  it('orders nothing after a no', async () => {
    const { shop, assistant } = openShop([...PURCHASE, 'I have not ordered it.']);
    await assistant.send('Buy me the floral dress.');
    expect(await assistant.confirm(false, QUESTION)).toEqual({ type: 'reply', text: 'I have not ordered it.' });
    expect(shop.state.orders).toEqual([]);
  });

  it('orders nothing when the person writes something in place of a yes, and still knows what was said before', async () => {
    const { shop, sent, assistant } = openShop([...PURCHASE, 'It is late. Shall I still order the dress?']);
    await assistant.send('Buy me the floral dress.');
    expect(await assistant.send('Wait, how late is it?')).toEqual({ type: 'reply', text: 'It is late. Shall I still order the dress?' });
    expect(shop.state.orders).toEqual([]);
    expect(assistant.awaitingConfirmation).toBe(false);
    expect(await assistant.confirm(true, QUESTION)).toEqual({ type: 'reply', text: 'Nothing was waiting for a yes.' });
    expect(sent.at(-1)!.filter(({ role }) => role === 'user').map(({ content }) => content)).toEqual(['Buy me the floral dress.', 'Wait, how late is it?']);
  });

  it('asks the model nothing more once it is closed', async () => {
    const { shop, sent, assistant } = openShop([...PURCHASE, 'I have not ordered it.']);
    await assistant.send('Buy me the floral dress.');
    const before = sent.length;
    assistant.close();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(sent).toHaveLength(before);
    expect(shop.state.orders).toEqual([]);
  });

  it('tells the agent what the person has done in between, before it acts on old news', async () => {
    const { shop, assistant, lastAnswer } = openShop([look(), ask('home.browse-dresses'), ask('catalog.search-dresses', { query: 'dress' }), 'Here they are.', ask('catalog.view-dress', { dressId: 'd3' }), 'You are in your cart.']);
    await assistant.send('Show me your dresses.');
    shop.openCart();
    await assistant.send('Open the red one.');
    expect(lastAnswer().refused).toBeDefined();
    expect(shop.state.page).toBe('cart');
  });

  it('goes on after the line to the model was broken', async () => {
    const { sent, assistant } = openShop([look(), new Error('the line is broken'), 'You are at the door of the shop.']);
    await expect(assistant.send('Where am I?')).rejects.toThrow('the line is broken');
    expect(await assistant.send('And now?')).toEqual({ type: 'reply', text: 'You are at the door of the shop.' });
    expect(sent.at(-1)!.map(({ role }) => role)).toEqual(['user', 'assistant', 'tool', 'user']);
  });

  it('ends a talk that takes too many steps, says so, and can still go on with the next one', async () => {
    const { assistant } = openShop([...Array.from({ length: 24 }, () => look()), 'I have looked around.', 'Hello.']);
    const { text } = (await assistant.send('Look around.')) as { text: string };
    expect(text).toMatch(/^I have looked around\.[^]*stopped before the model finished/);
    expect(await assistant.send('Hello?')).toEqual({ type: 'reply', text: 'Hello.' });
  });

  it('says so when no answer has come from the model', async () => {
    const { assistant } = openShop([{ content: '', stopReason: 'refusal' }, 'Hello.']);
    expect(await assistant.send('Hello?')).toEqual({ type: 'reply', text: 'The model has given no answer.' });
    expect(await assistant.send('Hello?')).toEqual({ type: 'reply', text: 'Hello.' });
  });
});
