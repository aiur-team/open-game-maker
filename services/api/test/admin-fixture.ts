import { schema } from '@ogm/db';

import { asUser, installUsers, makeApp, makeDeps, type TestUser } from './helpers.js';

const T0 = '2026-11-01T00:00:00.000Z';

const user = (userId: string, admin: boolean, capability: 'creator' | 'player'): TestUser => ({
  kind: 'user',
  userId,
  displayName: userId,
  email: `${userId}@example.com`,
  platformRole: admin ? 'admin' : 'none',
  capability,
});

// Accounts X: an owner, peer admins, a creator and a player. Y: another admin who owns its own game.
export const X = {
  owner: user('u-owner', true, 'creator'),
  admin: user('u-admin', true, 'creator'),
  admin2: user('u-admin2', true, 'creator'),
  creator: user('u-creator', false, 'creator'),
  player: user('u-player', false, 'player'),
  game: 'g-x',
  invite: 'i-x',
  mail: 'm-x',
};
export const Y = { admin: user('u-yadmin', true, 'creator'), game: 'g-y' };

export async function seededApp() {
  const deps = makeDeps();
  installUsers(deps, [X.owner, X.admin, X.admin2, X.creator, X.player, Y.admin]);
  // Budgets are per allow-list account (core#2272): every fixture user has signed up and is on the allow list.
  const accounts = [X.owner, X.admin, X.admin2, X.creator, X.player, Y.admin];
  deps.db
    .insert(schema.user)
    .values(
      accounts.map((u) => ({
        id: u.userId,
        email: u.email,
        name: u.displayName,
        emailVerified: true,
        createdAt: new Date(T0),
        updatedAt: new Date(T0),
      })),
    )
    .run();
  deps.db
    .insert(schema.allowedUsers)
    .values(
      accounts.map((u) => ({
        email: u.email,
        role:
          u.platformRole === 'admin'
            ? ('admin' as const)
            : u.capability === 'creator'
              ? ('maker' as const)
              : ('player' as const),
        addedBy: X.owner.userId,
        addedAt: T0,
      })),
    )
    .run();
  deps.db
    .insert(schema.games)
    .values([
      {
        id: X.game,
        ownerId: X.creator.userId,
        title: 'X game',
        visibility: 'listed',
        repoVisibility: 'private',
        createdAt: T0,
      },
      {
        id: Y.game,
        ownerId: Y.admin.userId,
        title: 'Y game',
        visibility: 'listed',
        repoVisibility: 'private',
        createdAt: T0,
      },
    ])
    .run();
  deps.db
    .insert(schema.invitations)
    .values({
      id: X.invite,
      kind: 'play',
      email: 'friend@example.com',
      tokenHash: 'hash-x',
      gameId: X.game,
      inviterId: X.creator.userId,
      expiresAt: '2099-01-01T00:00:00.000Z',
      createdAt: T0,
    })
    .run();
  deps.db
    .insert(schema.mailOutbox)
    .values({ id: X.mail, to: 'friend@example.com', subject: 'Invite', text: 'https://x/join/t', createdAt: T0 })
    .run();
  const { app } = await makeApp(deps);

  const call = (actor: TestUser, method: string, path: string, body?: unknown) =>
    app.request(`/api/v1/admin${path}`, {
      method,
      headers: { ...asUser(actor.userId), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  return { app, deps, call };
}
