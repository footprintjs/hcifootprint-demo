/**
 * THE ONE LIST: what can be done in the shop, and what has happened there, for the person and the agent alike.
 * The shop's session puts its actions on it. An agent gets two tools, `look` and `ask`, whatever the shop offers.
 * An action that needs a yes asks the person by itself. Nothing in src/app knows about any of this.
 */
import { isDeepStrictEqual } from 'node:util';
import { createActions, createTrail, type Confirm } from 'foottrailjs';
import { agentTools } from 'foottrailjs/tools';
import type { InteractionSession } from 'hcifootprint';
import { joinActionList } from 'hcifootprint/action-list';
import type { DressShop, ShopState } from '../app/shop.js';
import { project } from './connect.js';

/** Puts a question to the person. `false` is a no. */
export type AskPerson = (question: string) => Promise<boolean>;

export type OneList = ReturnType<typeof openOneList>;

/** What the person would get and pay. The shop says it, as the model has no word in the question. */
const billOf = ({ cart }: Readonly<ShopState>) =>
  `(${cart.map(({ name }) => name).join(', ')}: $${cart.reduce((sum, { price }) => sum + price, 0)})`;

export function openOneList(shop: DressShop, session: InteractionSession, askPerson: AskPerson) {
  const trail = createTrail();
  const list = createActions(trail);
  joinActionList(session, list);
  // The tap in connect.ts tells the session what is different. A press that changes nothing, such as the same search once more,
  // is over too, and somebody has to say so. Otherwise the agent waits for its end for ever.
  shop.subscribe((next, previous) => {
    const now = project(next);
    if (isDeepStrictEqual(now, project(previous))) session.updateState(now);
  });
  // An agent has no screen. The state holds the names of the results, and this says what a person reads beside them.
  list.add('shop.dresses', {
    does: 'Says the dresses in the results as they stand on the screen: id, name, color, size and price.',
    looks: () => shop.state.results.map(({ id, name, color, size, price }) => ({ id, name, color, size, price })),
  });
  // The page leads back to the dresses, and the session's map does not. Without this, an agent that has left them is stuck.
  list.add('shop.back-to-dresses', {
    does: 'Go back to the dresses, for another search or another dress (leads to the page "catalog")',
    reads: ['youAreOn'],
    writes: ['youAreOn'],
    needs: ({ state }) => ['home', 'catalog'].includes(String(state.youAreOn)) && 'It leads back from the pages behind them.',
    run: () => shop.navigate('catalog'),
    tells: () => ({ changes: { youAreOn: shop.state.page } }),
  });
  const agent = list.agent({ kind: 'agent', run: 'chat' });
  const confirm: Confirm = async (question, _until, { ask }) => {
    const words = ask === 'checkout.place-order' ? [...question, billOf(shop.state)] : question;
    return (await askPerson(words.join(' '))) && 'user';
  };
  return { trail, ...agentTools(agent, confirm) };
}
