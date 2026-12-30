/** Claude, for the assistant on the one list. One job: a model that is paid from a purse, and asks nothing once that is empty. */
import { anthropic, type LLMProvider } from 'agentfootprint/providers';
import type { Purse } from './purse.js';

export const MODEL = 'claude-haiku-5-5';

/**
 * The key comes from ANTHROPIC_API_KEY, or from the sign-in with `ant auth login`.
 * One call in a reply: the list judges all calls of a reply together, and the agent hands them over one by one.
 */
export const claude = (): LLMProvider => anthropic({ parallelToolCalls: false, timeout: 120_000 });

/** What stands in place of an answer once the purse is empty. */
export const limitReached = ({ most }: Pick<Purse, 'most'>) => `I have stopped: the limit of ${most} dollars is reached.`;

export function paidFrom(purse: Purse, model: LLMProvider): LLMProvider {
  return {
    ...model,
    stream: undefined, // what comes in pieces would go past the purse
    async complete(request, hooks) {
      if (purse.isEmpty()) {
        return { content: limitReached(purse), toolCalls: [], usage: { input: 0, output: 0 }, stopReason: 'end_turn' };
      }
      // It costs the same when nobody waits for it any more. So it runs to its end, and is paid.
      const answer = await model.complete({ ...request, signal: undefined }, hooks);
      purse.pay(answer.usage);
      return answer;
    },
  };
}
