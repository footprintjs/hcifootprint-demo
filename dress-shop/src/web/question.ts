/**
 * A yes comes from the page as a message of its own. One job: tell to which question it belongs, so that it counts for no other.
 * Two questions can have the same words, one after the other. So each gets a name of its own, and an answer has to bring it along.
 */
import { randomUUID } from 'node:crypto';
import type { ConfirmQuestion, TurnResult } from '../chatbot/assistant.js';

type Reply = Extract<TurnResult, { type: 'reply' }>;
/** A question as the page gets it. */
type Question = ConfirmQuestion & { type: 'confirm'; id: string };

const NOTHING_OPEN: Reply = { type: 'reply', text: 'Nothing was waiting for a yes.' };

export function createQuestions() {
  let open: Question | undefined;
  return {
    /** What the page gets to see of a turn. A question takes the place of the one before it. */
    show(turn: TurnResult): Reply | Question {
      if (turn.type === 'reply') return turn;
      const { affordanceId, summary } = turn.question;
      return (open = { type: 'confirm', id: randomUUID(), affordanceId, summary });
    },
    /** Takes the answer to a question, once. When it is for another one, it gives back what to show in place of doing it. */
    take(id: unknown): Reply | Question | undefined {
      if (!open || open.id !== id) return open ?? NOTHING_OPEN;
      open = undefined;
      return undefined;
    },
    /** The person has written something in place of an answer, and that is no yes. */
    drop(): void {
      open = undefined;
    },
  };
}
