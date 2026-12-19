import { createWorkEventLog } from '@ogm/builder';
import { expect, it } from 'vitest';

import { INTERNAL_TOKEN, makeApp, makeDeps } from '../helpers.js';

// The creator's words never go to GitHub (#3428): a worker on the host reads them here by the ticket's pointer.
it('lists a ticket’s app messages behind the internal token only', async () => {
  const deps = makeDeps();
  const events = createWorkEventLog(deps.db, () => new Date('2026-12-18T10:00:00Z'));
  events.record({ repo: 'Owner/Games', issue: 142 }, 'message.posted', { key: 'turn-7', text: 'Make it blue' });
  events.record({ repo: 'owner/games', issue: 143 }, 'message.posted', { key: 'turn-8', text: 'Another ticket' });
  const { app } = await makeApp(deps);
  const url = '/internal/work/messages?repo=owner/games&issue=142';

  const response = await app.request(url, { headers: { 'x-ogm-internal': INTERNAL_TOKEN } });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    messages: [{ key: 'turn-7', at: '2026-12-18T10:00:00.000Z', text: 'Make it blue' }],
  });
  expect((await app.request(url)).status).toBe(401);
  expect((await app.request(`${url}&x=1`, { headers: { 'x-ogm-internal': INTERNAL_TOKEN } })).status).toBe(400);
});
