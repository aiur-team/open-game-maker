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

// Posting the pointer only delivers a message; the worker's read is what consumes it, once (#3432).
it('records a message as consumed on the first worker read only', async () => {
  const deps = makeDeps();
  const events = createWorkEventLog(deps.db);
  const ref = { repo: 'owner/games', issue: 142 };
  events.record(ref, 'message.posted', { key: 'turn-7', text: 'Make it blue' });
  expect(events.list(ref, 'message.consumed')).toEqual([]);
  const { app } = await makeApp(deps);
  const read = async (more = '') => {
    const response = await app.request(`/internal/work/messages?repo=owner/games&issue=142${more}`, {
      headers: { 'x-ogm-internal': INTERNAL_TOKEN },
    });
    return ((await response.json()) as { messages: { key: string }[] }).messages.map(({ key }) => key);
  };

  // The launcher looks before it starts a worker (#3313): its look must not count as the worker's read.
  expect(await read('&unread=1')).toEqual(['turn-7']);
  expect(events.list(ref, 'message.consumed')).toEqual([]);
  expect(await read()).toEqual(['turn-7']);
  expect(await read()).toEqual(['turn-7']);
  expect(await read('&unread=1')).toEqual([]);
  expect(events.list(ref, 'message.consumed').map(({ detail }) => detail.key)).toEqual(['turn-7']);
});
