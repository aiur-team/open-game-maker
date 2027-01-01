import { schema } from '@ogm/db';
import { expect, it } from 'vitest';

import { acquire, branchUrl, ids, jsonHeaders, now, other, setup } from './design-route-fixtures.js';

it('tells another maker that somebody is editing, and lets them in afterwards', async () => {
  const { app, deps } = await setup();
  const at = new Date(now);
  deps.db
    .insert(schema.user)
    .values({ id: ids.other, name: 'Kit', email: other.email, emailVerified: true, createdAt: at, updatedAt: at })
    .run();
  deps.db
    .insert(schema.gameAccess)
    .values({ gameId: ids.game, email: other.email, access: 'edit', updatedBy: ids.creator, updatedAt: now })
    .run();
  const first = await acquire(app, 'first');

  const refused = await acquire(app, 'second', ids.other);
  expect(refused.response.status).toBe(423);
  expect(refused.body).toMatchObject({ error: 'lease_held' });

  await app.request(`${branchUrl}/lease`, {
    method: 'DELETE',
    headers: jsonHeaders(),
    body: JSON.stringify({ sessionId: 'first', token: first.body.token }),
  });
  expect((await acquire(app, 'second', ids.other)).response.status).toBe(200);
});
