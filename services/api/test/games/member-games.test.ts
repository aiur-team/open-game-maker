import { schema } from '@ogm/db';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { asUser, installUsers, makeApp, makeDeps, type TestUser } from '../helpers.js';

const owner: TestUser = {
  kind: 'user',
  userId: 'owner',
  displayName: 'Owner',
  email: 'owner@example.test',
  platformRole: 'none',
  capability: 'creator',
};
const member: TestUser = {
  ...owner,
  userId: 'member',
  displayName: 'Member',
  email: 'member@example.test',
  capability: 'player',
};
const hidden: TestUser = { ...member, userId: 'hidden', displayName: 'Hidden', email: 'hidden@example.test' };

async function setup() {
  const deps = makeDeps();
  installUsers(deps, [owner, member, hidden]);
  const now = new Date();
  for (const id of ['member-game', 'other-game'])
    deps.db
      .insert(schema.games)
      .values({
        id,
        ownerId: owner.userId,
        title: id,
        visibility: 'private',
        repoVisibility: 'private',
        createdAt: now.toISOString(),
      })
      .run();
  deps.db
    .insert(schema.user)
    .values(
      [owner, member, hidden].map((user) => ({
        id: user.userId,
        email: user.email,
        name: user.displayName,
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      })),
    )
    .run();
  deps.db
    .insert(schema.gameAccess)
    .values({
      gameId: 'member-game',
      email: hidden.email,
      access: 'hide',
      updatedBy: owner.userId,
      updatedAt: now.toISOString(),
    })
    .run();
  return { deps, ...(await makeApp(deps)) };
}

type App = Awaited<ReturnType<typeof makeApp>>['app'];
const play = (app: App, id: string, user?: TestUser) =>
  app.request(`/api/v1/games/${id}/play`, { method: 'POST', headers: user ? asUser(user.userId) : {} });
const listed = async (app: App, user: TestUser) =>
  (
    (await (await app.request('/api/v1/games', { headers: asUser(user.userId) })).json()) as { games: { id: string }[] }
  ).games.map((game) => game.id);

describe('member games', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('lets any signed-in account list and play a named private game, and nothing else', async () => {
    vi.stubEnv('OGM_MEMBER_GAMES', 'missing-game, member-game');
    const { app, deps } = await setup();
    expect(await listed(app, member)).toEqual(['member-game']);
    expect((await app.request('/api/v1/games/member-game', { headers: asUser(member.userId) })).status).toBe(200);
    expect((await play(app, 'member-game', member)).status).toBe(200);
    expect((await play(app, 'other-game', member)).status).toBe(403);
    expect((await app.request('/api/v1/games/other-game', { headers: asUser(member.userId) })).status).toBe(404);
    expect(
      deps.db
        .select()
        .from(schema.games)
        .all()
        .map((game) => game.visibility),
    ).toEqual(['private', 'private']);
  });

  it('refuses signed-out visitors, hidden accounts and edits', async () => {
    vi.stubEnv('OGM_MEMBER_GAMES', 'member-game');
    const { app } = await setup();
    expect((await play(app, 'member-game')).status).toBe(401);
    expect((await play(app, 'member-game', hidden)).status).toBe(403);
    expect(await listed(app, hidden)).toEqual([]);
    const edit = await app.request('/api/v1/games/member-game', {
      method: 'PATCH',
      headers: { ...asUser(member.userId), 'content-type': 'application/json' },
      body: JSON.stringify({ demo: true }),
    });
    expect(edit.status).toBeGreaterThanOrEqual(400);
  });

  it('shows the owner these players as play', async () => {
    vi.stubEnv('OGM_MEMBER_GAMES', 'member-game');
    const { app, deps } = await setup();
    deps.db
      .insert(schema.allowedUsers)
      .values({ email: member.email, role: 'player', addedBy: owner.userId, addedAt: new Date().toISOString() })
      .run();
    const res = await app.request('/api/v1/games/member-game/access', { headers: asUser(owner.userId) });
    const { users } = (await res.json()) as { users: { email: string; access: string }[] };
    expect(users.find((user) => user.email === member.email)?.access).toBe('play');
  });

  it('grants nothing when the setting is empty', async () => {
    const { app } = await setup();
    expect(await listed(app, member)).toEqual([]);
    expect((await play(app, 'member-game', member)).status).toBe(403);
  });
});
