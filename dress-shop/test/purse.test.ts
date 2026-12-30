import { mock } from 'agentfootprint/providers';
import { describe, expect, it } from 'vitest';
import { paidFrom } from '../src/chatbot/claude.js';
import { createPurse } from '../src/chatbot/purse.js';
import { startShop } from './real-shop.js';
import { openStandIn } from './stand-in.js';

const request = { model: 'anthropic', messages: [{ role: 'user', content: 'Hello' }] } as const;

describe('the purse', () => {
  it('counts what Claude Haiku 5.5 costs', () => {
    const purse = createPurse(1);
    purse.pay({ input: 10_000, output: 2_000, cacheWrite: 4_000, cacheRead: 80_000 });
    expect(purse.spent).toBeCloseTo(0.001 + 0.001 + 0.0005 + 0.0008, 10);
  });

  it('counts a very long prompt five times', () => {
    const [short, long] = [createPurse(1), createPurse(1)];
    short.pay({ input: 100_000, output: 0 });
    long.pay({ input: 100_001, output: 0 });
    expect(long.spent / short.spent).toBeCloseTo(5, 3);
  });

  it('is empty at its limit, and when the limit is not a number', () => {
    const purse = createPurse(0.01);
    expect(purse.isEmpty()).toBe(false);
    purse.pay({ input: 100_000, output: 0 });
    expect(purse.isEmpty()).toBe(true);
    expect(createPurse(Number('a dollar')).isEmpty()).toBe(true);
  });

  it('pays for each reply, and asks the model nothing once it is empty', async () => {
    let asked = 0;
    const purse = createPurse(0.01);
    const model = paidFrom(purse, mock({ respond: () => ({ content: `Reply ${(asked += 1)}`, usage: { input: 60_000, output: 0 } }) }));
    expect(await model.complete(request)).toMatchObject({ content: 'Reply 1' });
    expect(purse.spent).toBeCloseTo(0.006, 10);
    expect(await model.complete(request)).toMatchObject({ content: 'Reply 2' });
    expect(await model.complete(request)).toMatchObject({ content: 'I have stopped: the limit of 0.01 dollars is reached.', toolCalls: [] });
    expect(asked).toBe(2);
  });

  it('counts a reply too that nobody waits for any more', async () => {
    const purse = createPurse(1);
    let signal: AbortSignal | undefined;
    const model = paidFrom(purse, { ...mock({ reply: 'Hello' }), complete: async (sent) => ((signal = sent.signal), { content: 'Hello', toolCalls: [], usage: { input: 10_000, output: 0 }, stopReason: 'end_turn' }) });
    await model.complete({ ...request, signal: AbortSignal.abort() });
    expect(signal).toBeUndefined();
    expect(purse.spent).toBeCloseTo(0.001, 10);
  });

  it('sees all that the real server asks Claude on the one list, and the debugger adds nothing to it', async () => {
    const model = await openStandIn(Array.from({ length: 3 }, () => ({ type: 'text', text: 'Hello.' })));
    const { port, stop } = await startShop('list', model.url);
    try {
      const at = (path: string, body?: object) => fetch(`http://localhost:${port}${path}`, body && { method: 'POST', body: JSON.stringify(body) });
      await at('/api/chat', { message: 'Hello' });
      const { cost } = (await (await at('/api/view')).json()) as { cost: { spent: number } };
      expect(cost.spent).toBeCloseTo((0.1 + 0.5) / 1_000_000, 12); // one token in, one token out
      expect(await (await at('/debug')).text()).toContain('EXTRAS = false ?');
      for (const extra of ['/api/score', '/api/explain']) expect(await (await at(extra, { prompt: 'Why?' })).json()).toEqual({ error: expect.any(String) });
      expect(model.count()).toBe(1);
    } finally {
      stop();
      model.close();
    }
  }, 30_000);
});
