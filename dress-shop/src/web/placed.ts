/**
 * After a yes the model tells what has become of the order. One job: when its reply ends before that, say it in its place.
 * It says only what the shop itself knows: which orders there are since that yes.
 */
import type { Order } from '../app/shop.js';
import type { TurnResult } from '../chatbot/assistant.js';

/** @param early What a reply says that has ended early. */
export function createPlaced(orders: () => readonly Pick<Order, 'id' | 'total'>[], early: readonly string[]) {
  let before: number | undefined; // how many orders there were at the first yes since the last reply

  /** What no reply has told of yet. From now on it counts as told. */
  function take(): string {
    const untold = before === undefined ? [] : orders().slice(before);
    before = undefined;
    return untold.map(({ id, total }) => `Order ${id} is placed ($${total}). `).join('');
  }

  return {
    take,
    /** The person has said yes. */
    yes(): void {
      before ??= orders().length;
    },
    /** What the person gets to read. A reply that the model has brought to its end stays as it is. */
    toldIn(turn: TurnResult): TurnResult {
      if (turn.type !== 'reply') return turn;
      const untold = take();
      return early.includes(turn.text) ? { type: 'reply', text: `${untold}${turn.text}`.trim() } : turn;
    },
  };
}
