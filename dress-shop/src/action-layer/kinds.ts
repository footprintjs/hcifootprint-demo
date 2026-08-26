/**
 * The shop's VOCABULARY — every kind the action layer may name, declared
 * once, mounted on the runtime. Matching everywhere else (surfaces, offers,
 * requests) is exact identity against this list: an unknown kind refuses at
 * connect time instead of making every future match a guess.
 *
 * Tutorial note: this is step 1 of making an existing app agent-operable.
 * The words come from the APP's own domain (dress, order, size), not from
 * the library — the library only holds the law that the words are governed.
 */
import { declareKinds } from 'hcifootprint';

export const SHOP_KINDS = declareKinds({
  dress: { docs: 'one dress record from the catalog' },
  'dress.list': { docs: 'a list of dresses — what search and filter return' },
  'dress.query': { docs: 'free-text search words typed by a shopper' },
  'dress.color': { docs: 'a color facet used to narrow results' },
  'dress.id': { docs: "a catalog id like 'd3' — identity, never guessed" },
  'dress.size': { docs: 'S / M / L — the size a person picks, never the agent' },
  order: { docs: 'a placed order with items and a total' },
  'order.id': { docs: "an order id like 'ord-1'" },
  'order.status': { docs: 'processing / shipped / delivered' },
  // Governed on purpose with NO surface collecting it: asking for it is
  // legal, and the miss lands in channelGaps() as a COUNTED fact — the
  // degradation record is the backlog written by actual usage.
  'gift.wrap': { docs: 'a gift-wrap choice no page collects yet' },
});
