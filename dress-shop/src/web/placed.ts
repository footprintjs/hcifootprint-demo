/**
 * After a yes the model tells what has become of the order. One job: where its reply does not name the order, say in its place that it is there.
 * It says only what the shop itself knows: which orders there are since that yes, without those that the person has placed on the page.
 */
import type { Order } from '../app/shop.js';
import type { TurnResult } from '../chatbot/assistant.js';

const isNamedIn = (text: string, id: string) => new RegExp(`\\b${id}\\b`, 'i').test(text);

export function createPlaced(orders: () => readonly Pick<Order, 'id' | 'total'>[]) {
  let before: number | undefined; // how many orders there were at the first yes since the last reply
  const own = new Set<string>(); // placed by the person on the page, who knows of them

  /** The orders since then that neither the person nor this text has told of. From now on all of them count as told. */
  function take(text = ''): string {
    const since = before === undefined ? [] : orders().slice(before);
    before = undefined;
    return since.filter(({ id }) => !own.has(id) && !isNamedIn(text, id)).map(({ id, total }) => `Order ${id} is placed ($${total}). `).join('');
  }

  return {
    take,
    /** The person has said yes. */
    yes(): void {
      before ??= orders().length;
    },
    /** The person has placed this one on the page. */
    byPerson({ id }: Pick<Order, 'id'>): void {
      own.add(id);
    },
    /** What the person gets to read. A reply that names each order stays as it is. */
    toldIn(turn: TurnResult): TurnResult {
      const untold = turn.type === 'reply' && take(turn.text);
      return untold ? { type: 'reply', text: `${untold}${turn.text}`.trim() } : turn;
    },
  };
}
