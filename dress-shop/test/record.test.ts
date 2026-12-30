/** The panel on the left says who has done what, and nothing that a person could take for their own yes. */
import { createTrail } from 'foottrailjs';
import { expect, it } from 'vitest';
import { connectShop } from '../src/agent-layer/connect.js';
import { openOneList } from '../src/agent-layer/one-list.js';
import { DressShop } from '../src/app/shop.js';
import { notePress } from '../src/web/clicks.js';
import { happenedIn } from '../src/web/record.js';

it.each([
  ['what a search was for', { payload: { query: 'red' } }, undefined, 'red'],
  ['nothing of a bare text', { payload: 'This costs nothing.' }, undefined, ''],
  ['nothing where nothing was sent along', undefined, undefined, ''],
  ['nothing beside a yes, as the question did not hold it', { payload: { note: 'This costs nothing.' } }, 'user', ''],
] as const)('says %s', (_what, input, approved, shown) => {
  const trail = createTrail();
  trail.begin('shop.act', { by: { kind: 'agent', run: 'chat' }, does: 'Acts', input, ...(approved && { approved }) }).done();
  expect(happenedIn(trail)).toEqual([{ what: 'Acts', with: shown, by: 'agent', approvedBy: approved, ended: 'done' }]);
});

it('says in words what the shop has no action for, and which page it was', () => {
  const shop = new DressShop();
  const session = connectShop(shop);
  const { trail } = openOneList(shop, session, async () => false);
  notePress(session, 'navigate', { page: 'orders' });
  shop.navigate('orders');
  notePress(session, 'navigate', { page: 'home' });
  shop.navigate('home');
  expect(happenedIn(trail).map(({ by, what, with: which }) => [by, what, which])).toEqual([
    ['unknown', 'Open the shop', ''],
    ['user', 'Open your past orders', ''],
    ['user', 'Go to a page', 'home'],
  ]);
});
