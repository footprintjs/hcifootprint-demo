/**
 * The page in a real browser. Its script stands in page.ts as a text, so no type check looks into it.
 * The browser is Google Chrome, which GitHub's computers have already. On another one without it these tests are skipped. On GitHub they fail then.
 */
import { chromium } from 'playwright-core';
import { afterAll, describe, expect, it, onTestFinished } from 'vitest';
import { atTheCheckout, PURCHASE, say } from './at-the-checkout.js';

const browser = await chromium.launch({ channel: 'chrome' }).catch((error: unknown) => {
  if (process.env['CI']) throw error;
});
afterAll(() => browser?.close());

/** The chat as a person reads and uses it. */
async function openChat(url: string) {
  const page = await browser!.newPage();
  onTestFinished(() => page.close());
  page.setDefaultTimeout(20_000);
  const faults: string[] = [];
  page.on('pageerror', ({ message }) => faults.push(message));
  await page.goto(url);
  await page.getByRole('button', { name: 'Ask our stylist' }).click();
  return {
    /** What has gone wrong in the script of the page. */
    faults,
    async write(text: string) {
      await page.getByPlaceholder('Message the stylist…').fill(text);
      await page.getByRole('button', { name: 'Send' }).click();
    },
    press: (name: 'Approve' | 'Decline') => page.getByRole('button', { name }).click(),
    /** Waits for it. */
    reads: (text: string) => page.locator('#log').getByText(text).waitFor(),
    /** How many questions can be answered. */
    questions: () => page.getByRole('button', { name: 'Approve' }).count(),
  };
}

describe.skipIf(!browser).each(['list', 'direct'] as const)('a question on the page: %s', (mode) => {
  const { before, after } = PURCHASE[mode];

  it('is still there after a word for the lab, and takes a yes and a no', async () => {
    const shop = await atTheCheckout(mode, [...before, ...after, say('It is ordered.'), ...before, say('It is not ordered.')]);
    const orders = async () => (await shop.answerTo('/api/view'))['orders'];
    const chat = await openChat(shop.url);

    await chat.write('Order it.');
    await chat.reads('Place the order');
    await chat.write('[features]');
    await chat.reads('feature lab — bracket commands');
    expect(await chat.questions()).toBe(1);
    expect(await orders()).toEqual([]);
    await chat.press('Approve');
    await chat.reads('It is ordered.');
    expect(await orders()).toHaveLength(1);

    await shop.toTheCheckout();
    await chat.write('Order one more.');
    await chat.reads('Place the order');
    await chat.press('Decline');
    await chat.reads('It is not ordered.');
    expect(await orders()).toHaveLength(1);
    expect(chat.faults).toEqual([]);
  }, 60_000);

  it('goes for good as soon as the person writes something in place of a yes', async () => {
    const seen: number[] = [];
    const whileAtWork = async () => {
      seen.push(await chat.questions());
      await chat.write('[lab on]'); // that does not bring it back
      await chat.reads('feature lab: ON');
      seen.push(await chat.questions());
      return say('I wait.');
    };
    const shop = await atTheCheckout(mode, [...before, whileAtWork]);
    const chat = await openChat(shop.url);

    await chat.write('Order it.');
    await chat.reads('Place the order');
    await chat.write('Wait a moment.');
    await chat.reads('I wait.');
    expect([...seen, await chat.questions()]).toEqual([0, 0, 0]);
    expect(chat.faults).toEqual([]);
  }, 60_000);
});
