/** The panel on the left says who has done what, and nothing that a person could take for their own yes. */
import { createTrail } from 'foottrailjs';
import { expect, it } from 'vitest';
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
