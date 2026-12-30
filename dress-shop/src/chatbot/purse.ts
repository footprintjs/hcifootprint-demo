/** What the talks with the model have cost, in dollars, and whether there is still something left. One job: count. */
import type { LLMResponse } from 'agentfootprint/providers';

/** Claude Haiku 5.5, in dollars for a million tokens (as of December 2026). A prompt of more than 100,000 tokens costs five times as much. */
const PRICE = { input: 0.1, output: 0.5, cacheWrite: 0.125, cacheRead: 0.01 };
const LONG_PROMPT = 100_000;

export type Purse = ReturnType<typeof createPurse>;

export function createPurse(most: number) {
  let spent = 0;
  return {
    most,
    get spent() {
      return spent;
    },
    /** A limit that is not a number counts as nothing left. */
    isEmpty: () => !(spent < most),
    /** `input` is what the cache did not hold, as Claude counts it. */
    pay({ input, output, cacheWrite = 0, cacheRead = 0 }: LLMResponse['usage']): void {
      const times = input + cacheWrite + cacheRead > LONG_PROMPT ? 5 : 1;
      spent += (times * (input * PRICE.input + output * PRICE.output + cacheWrite * PRICE.cacheWrite + cacheRead * PRICE.cacheRead)) / 1_000_000;
    },
  };
}
