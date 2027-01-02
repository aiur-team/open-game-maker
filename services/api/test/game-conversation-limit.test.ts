import { schema } from '@ogm/db';
import { expect, it } from 'vitest';

import { writeLimits } from '../src/energy/store.js';
import { creator } from './design-route-fixtures.js';
import { path, proposal, setup } from './game-conversation-change-fixtures.js';
import { asUser } from './helpers.js';

// #5031: the chat could only say "used up", not when it goes on.
it('keeps when a request refused for minerals can start', async () => {
  const { app, deps, send } = await setup({ reply: 'On it.', proposal });
  deps.db.update(schema.games).set({ githubOwner: 'example', githubRepo: 'forest', slug: 'forest' }).run();
  writeLimits(deps.db, { day: 1, week: null, month: null, voice: null, images: null }, new Date());
  const sent = await (await send()).json();
  expect(sent).toMatchObject({ admissionError: 'energy_limit_reached', jobId: null });
  expect(Date.parse(sent.admissionResetsAt)).toBeGreaterThan(Date.now());
  const { messages } = await (await app.request(`${path}?branch=main`, { headers: asUser(creator.userId) })).json();
  expect(messages).toMatchObject([{ admissionResetsAt: sent.admissionResetsAt }]);
});
