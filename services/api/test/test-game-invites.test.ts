import { schema } from '@ogm/db';
import { expect, it } from 'vitest';
import { signInRoleForEmail } from '../src/auth/allow-list.js';
import { hashOf } from '../src/invites/tokens.js';
import { asUser, installUsers, makeApp } from './helpers.js';
import { ids, setup } from './release-fixtures.js';

it('hides and refuses invitations to test games, including existing links', async () => {
  const { deps } = setup();
  const player = {
    kind: 'user',
    userId: 'u-player',
    displayName: 'Player',
    email: 'player@example.test',
    platformRole: 'none',
    capability: 'player',
  } as const;
  const admin = {
    kind: 'user',
    userId: 'u-admin',
    displayName: 'Admin',
    email: 'admin@example.test',
    platformRole: 'admin',
    capability: 'creator',
  } as const;
  installUsers(deps, [player, admin]);
  const token = 'existing-invite';
  deps.db
    .insert(schema.invitations)
    .values({
      id: 'invite',
      kind: 'play',
      email: player.email,
      gameId: ids.game,
      inviterId: ids.user,
      tokenHash: hashOf(token),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      createdAt: new Date().toISOString(),
    })
    .run();
  expect(signInRoleForEmail(deps.db, player.email)).toBe('player');
  deps.db.update(schema.games).set({ test: true }).run();
  expect(signInRoleForEmail(deps.db, player.email)).toBeNull();
  const { app } = await makeApp(deps);
  const create = await app.request('/api/v1/invites', {
    method: 'POST',
    headers: { ...asUser(admin.userId), 'content-type': 'application/json' },
    body: JSON.stringify({ kind: 'play', gameId: ids.game, email: player.email }),
  });
  expect(create.status).toBe(404);
  const addUser = await app.request('/api/v1/admin/users', {
    method: 'POST',
    headers: { ...asUser(admin.userId), 'content-type': 'application/json' },
    body: JSON.stringify({ email: player.email, role: 'player', gameId: ids.game }),
  });
  expect(addUser.status).toBe(404);
  expect(signInRoleForEmail(deps.db, player.email)).toBeNull();
  const listed = await app.request('/api/v1/invites', { headers: asUser(ids.user) });
  expect(await listed.json()).toEqual({ invitations: [] });
  const accepted = await app.request(`/api/v1/invites/${token}/accept`, {
    method: 'POST',
    headers: asUser(player.userId),
  });
  expect(accepted.status).toBe(404);
  expect(deps.db.select().from(schema.gameGrants).all()).toEqual([]);
  expect(deps.db.select().from(schema.invitations).all()).toHaveLength(1);
});
