/** The chat in the terminal, as a program of its own. */
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { act, MAY_I, ORDER, say } from './at-the-checkout.js';
import { startChat } from './real-shop.js';
import { openStandIn } from './stand-in.js';

const TO_THE_CHECKOUT = [act('home.browse-dresses'), act('catalog.search-dresses', { query: '' }), act('catalog.view-dress', { dressId: 'd3' }), act('product.add-to-cart'), act('go-to-cart'), act('cart.proceed-to-checkout')];

/** The chat with a model that plays these answers. */
async function openChat(answers: Parameters<typeof openStandIn>[0]) {
  const model = await openStandIn(answers);
  onTestFinished(model.close);
  const { write, stop, terminal } = startChat(model.url);
  onTestFinished(stop);
  /** Waits until that stands there so many times. */
  const reads = (text: string, times = 1) => vi.waitFor(() => expect(terminal().split(text)).toHaveLength(times + 1), 15_000);
  return { model, write, reads };
}

describe('the chat in the terminal, when somebody writes while the model is at work', () => {
  it('hears "Stop!", which takes back a yes that is not used yet', async () => {
    const stop = async () => (chat.write('Stop!'), await chat.reads('[the assistant is still at work'), ORDER);
    const chat = await openChat([...TO_THE_CHECKOUT, MAY_I, stop, MAY_I, say('I have not ordered it.')]);
    chat.write('Buy the floral dress.');
    await chat.reads('confirm> ');
    chat.write('yes');
    await chat.reads('confirm> ', 2); // the model has to ask once more
    chat.write('no');
    await chat.reads('assistant> I have not ordered it.');
    chat.write('/state');
    await chat.reads('"orderCount": 0');
  }, 30_000);

  it('hears it also when it comes in one piece with the yes', async () => {
    const chat = await openChat([...TO_THE_CHECKOUT, MAY_I, ORDER, say('I have to ask you again.')]);
    chat.write('Buy the floral dress.');
    await chat.reads('confirm> ');
    chat.write('yes\nStop!');
    await chat.reads('assistant> I have to ask you again.');
    chat.write('/state');
    await chat.reads('"orderCount": 0');
  }, 30_000);

  it('hears it during the first message too, and takes no command for talk', async () => {
    const both = async () => (chat.write('/state\nWait'), await chat.reads('[the assistant is still at work'), say('Here I am.'));
    const chat = await openChat([both]);
    chat.write('Hello');
    await chat.reads('assistant> Here I am.');
    await chat.reads('[the assistant is still at work'); // once, for "Wait"
  }, 30_000);

  it('begins no talk of its own with a line that comes when the model is not at work', async () => {
    const chat = await openChat([say('Here I am.'), say('Yes, still.')]);
    chat.write('/state\nHello');
    await chat.reads('"orderCount": 0');
    chat.write('Are you there?');
    await chat.reads('assistant> Here I am.');
    chat.write('/state\nHello'); // now the work on a message is over
    await chat.reads('"orderCount": 0', 2);
    chat.write('Still there?');
    await chat.reads('assistant> Yes, still.');
    expect(chat.model.count()).toBe(2);
  }, 30_000);
});
