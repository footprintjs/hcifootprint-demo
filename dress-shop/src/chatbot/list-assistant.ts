/**
 * The shop's assistant on the one list. One job: carry the talk on, and stop where only the person can answer.
 * AgentFootprint runs the model and remembers the talk. The list itself asks the person before it does what needs a yes.
 */
import { agentThinkingTrace } from 'agentfootprint/observe';
import type { LLMProvider } from 'agentfootprint/providers';
import type { AskPerson, OneList } from '../agent-layer/one-list.js';
import type { TurnResult } from './assistant.js';
import { MODEL } from './claude.js';
import { agentOnList } from './list-agent.js';

const reply = (text: string): TurnResult => ({ type: 'reply', text });
/** What the reply says when the model has not come to its end. */
export const NO_ANSWER = 'The model has given no answer.';
export const STOPPED = 'I have stopped here.';

export function createListAssistant(open: (askPerson: AskPerson) => OneList, provider: LLMProvider) {
  let answer: ((yes: boolean) => void) | undefined;
  let running: Promise<TurnResult> | undefined;
  let waiting = new AbortController();
  let tell: (turn: TurnResult) => void = () => undefined;
  let task = '';

  const list = open(
    (summary) =>
      new Promise((resolve) => {
        answer = resolve;
        tell({ type: 'confirm', question: { affordanceId: '', summary } });
      }),
  );
  const thinking = agentThinkingTrace({ agent: 'Maison Stylist', model: MODEL, asker: 'you' });
  const agent = agentOnList(list, provider, thinking);

  async function talk(message: string, signal: AbortSignal): Promise<TurnResult> {
    try {
      const said = await (agent.checkpoint() ? agent.followUp(message, { env: { signal } }) : agent.run(message, { env: { signal } }));
      return reply(String(said) || NO_ANSWER);
    } catch (error) {
      if (signal.aborted) return reply(STOPPED);
      throw error;
    }
  }

  /** Whatever comes first: the end of the talk, or a question that only the person can answer. */
  const next = () => Promise.race([running!, new Promise<TurnResult>((resolve) => { tell = resolve; })]);

  /** Nobody waits any more, so nothing new is begun, and an open question gets no yes. */
  function stop(): void {
    answer = undefined;
    waiting.abort();
  }

  return {
    trail: list.trail,
    get awaitingConfirmation() {
      return answer !== undefined;
    },
    /** Who writes something in place of a yes has not said yes. So what was at work ends first. */
    async send(message: string): Promise<TurnResult> {
      stop();
      await running?.catch(() => undefined);
      waiting = new AbortController();
      thinking.clear();
      running = talk((task = message), waiting.signal);
      return next();
    },
    async confirm(yes: boolean): Promise<TurnResult> {
      if (!answer) return reply('Nothing was waiting for a yes.');
      const say = answer;
      answer = undefined;
      const soon = next();
      say(yes);
      return soon;
    },
    /** What the model has read and chosen since the last message, for the debugger. */
    trace: async () => thinking.getTrace({ task }),
    close: stop,
  };
}
