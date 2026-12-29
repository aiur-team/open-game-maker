import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

import { originalsSetting } from '../../src/asset-originals/policy.js';
import { seededApp, X } from '../admin-fixture.js';
import { agentFixture, EMAIL } from '../agents.fixture.js';

it('starts at licence, and only an admin reads or changes it', async () => {
  const { call, deps } = await seededApp();
  expect(originalsSetting(deps.db)).toBe('licence');
  expect(await (await call(X.admin, 'GET', '/assets')).json()).toEqual({ originals: 'licence' });

  for (const actor of [X.creator, X.player]) {
    expect((await call(actor, 'GET', '/assets')).status).toBe(403);
    expect((await call(actor, 'PATCH', '/assets', { originals: 'members' })).status).toBe(403);
  }
  for (const body of [{}, { originals: 'everyone' }, { originals: 'members', other: 1 }])
    expect((await call(X.admin, 'PATCH', '/assets', body)).status).toBe(400);
  expect(originalsSetting(deps.db)).toBe('licence');

  const changed = await call(X.admin, 'PATCH', '/assets', { originals: 'members' });
  expect(await changed.json()).toEqual({ originals: 'members' });
  expect(originalsSetting(deps.db)).toBe('members');
  await call(X.admin, 'PATCH', '/assets', { originals: 'licence' });
  expect(originalsSetting(deps.db)).toBe('licence');
});

it('is licence when the stored value is not one it knows', async () => {
  const { call, deps } = await seededApp();
  await call(X.admin, 'PATCH', '/assets', { originals: 'members' });
  deps.db.update(schema.appMeta).set({ value: 'all' }).where(eq(schema.appMeta.key, 'assets.originals')).run();
  expect(originalsSetting(deps.db)).toBe('licence');
});

it('follows the rights of an agent’s user, and refuses a visitor', async () => {
  const { agent, deps, role, send } = await agentFixture();
  const { headers } = await agent();
  const change = (sent: Record<string, string>) => send('/admin/assets', sent, { originals: 'members' }, 'PATCH');
  expect((await change({})).status).toBe(401);
  expect((await change(headers)).status).toBe(403);
  expect(originalsSetting(deps.db)).toBe('licence');
  role(EMAIL, 'admin');
  expect((await change(headers)).status).toBe(200);
});
