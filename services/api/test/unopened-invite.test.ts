import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { actorFromPrincipal } from '../src/accounts/actor.js';
import { acceptInvitation, createInvitation } from '../src/invites/invites.js';
import { createRoomInvitation } from '../src/rooms/rooms.js';
import { asUser, installUsers, makeApp, makeDeps, type TestUser } from './helpers.js';

const person = (name: string, capability: TestUser['capability'] = 'player'): TestUser => ({
  kind: 'user',
  userId: `u-${name}`,
  email: `${name}@example.com`,
  displayName: name,
  platformRole: 'none',
  capability,
});
const host = person('host', 'creator');
const friend = person('friend');
const stranger = person('stranger');
const { allowedUsers, gameAccess, gameGrants, games, invitations, roomMembers, rooms, user } = schema;

/** The room of a private game, and a friend who is signed in but may not play that game yet. */
async function setup() {
  const deps = makeDeps();
  const now = new Date();
  const createdAt = now.toISOString();
  installUsers(deps, [host, friend, stranger]);
  for (const { userId, email, displayName } of [friend, stranger]) {
    const account = { id: userId, email: email.toUpperCase(), name: displayName, emailVerified: true };
    deps.db
      .insert(user)
      .values({ ...account, createdAt: now, updatedAt: now })
      .run();
  }
  for (const id of ['g-1', 'g-2']) {
    const game = { id, ownerId: host.userId, title: id, visibility: 'private', repoVisibility: 'private' } as const;
    deps.db
      .insert(games)
      .values({ ...game, createdAt })
      .run();
  }
  const room = { id: 'room-1', gameId: 'g-1', branchId: 'branch-1', buildId: 'build-1', maxPlayers: 4 };
  deps.db
    .insert(rooms)
    .values({ ...room, ownerId: host.userId, createdAt })
    .run();
  const { url, code } = await createRoomInvitation(deps, host, 'room-1', {});
  const { app } = await makeApp(deps);
  const join = async (reference: string) => {
    const response = await app.request(`/api/v1/join/${reference}`, { headers: asUser(friend.userId) });
    return { status: response.status, body: await response.json() };
  };
  const invite = ({ gameId = 'g-1', email = friend.email, nowMs = Date.now() } = {}) =>
    createInvitation(deps, actorFromPrincipal(host), { kind: 'play', email, gameId }, { nowMs, delivery: 'link' });
  return { db: deps.db, deps, invite, byLink: () => join(url.split('/').at(-1)!), byCode: () => join(code!) };
}
type World = Awaited<ReturnType<typeof setup>>;

describe('a room link opened before the invitation in the email (#3963)', () => {
  it('says that the invitation waits, opens nothing by itself, and lets the friend in once it is opened', async () => {
    const { db, deps, invite, byLink, byCode } = await setup();
    const { id, token } = await invite();
    for (const join of [byLink, byCode])
      expect(await join()).toEqual({ status: 403, body: { error: 'invite_unopened' } });
    expect(db.select().from(gameGrants).all()).toEqual([]);
    expect(db.select().from(roomMembers).all()).toEqual([]);
    expect(db.select().from(invitations).where(eq(invitations.id, id)).get()).toMatchObject({ acceptedAt: null });

    await acceptInvitation(deps, token, friend.userId);
    expect(await byLink()).toMatchObject({ status: 200, body: { roomId: 'room-1' } });
  });

  it.each<[string, (world: World) => unknown]>([
    ['nobody was invited', () => undefined],
    ['another address was invited', ({ invite }) => invite({ email: stranger.email })],
    ['the invitation is for another game', ({ invite }) => invite({ gameId: 'g-2' })],
    ['it has expired', ({ invite }) => invite({ nowMs: Date.now() - 73 * 60 * 60 * 1000 })],
    [
      'it was withdrawn',
      async ({ db, invite }) => {
        const { id } = await invite();
        db.update(invitations).set({ revokedAt: new Date().toISOString() }).where(eq(invitations.id, id)).run();
      },
    ],
    [
      'the address is not confirmed',
      async ({ db, invite }) => {
        await invite();
        db.update(user).set({ emailVerified: false }).run();
      },
    ],
  ])('answers as ever when %s', async (_, arrange) => {
    const world = await setup();
    await arrange(world);
    for (const join of [world.byLink, world.byCode])
      expect(await join()).toEqual({ status: 403, body: { error: 'private_game' } });
  });

  it('answers as ever when the host has hidden the game from the friend', async () => {
    const { db, invite, byLink } = await setup();
    await invite();
    const hidden = { gameId: 'g-1', email: friend.email, access: 'hide', updatedBy: host.userId } as const;
    db.insert(gameAccess)
      .values({ ...hidden, updatedAt: new Date().toISOString() })
      .run();
    expect(await byLink()).toEqual({ status: 403, body: { error: 'game_hidden' } });
  });
});

describe('the people a game was offered to by email, in its access list (#3967)', () => {
  /** The addresses the owner's Access page shows as invited, and how often it lists the friend with a switch. */
  const access = async ({ deps }: World, reader = host) => {
    const { app } = await makeApp(deps);
    const response = await app.request('/api/v1/games/g-1/access', { headers: asUser(reader.userId) });
    const body = (await response.json()) as { users?: { email: string }[]; invited?: string[] };
    const listed = body.users?.filter(({ email }) => email === friend.email).length;
    return { status: response.status, invited: body.invited, listed };
  };

  it('names an invited friend from the moment the email is sent until it is opened', async () => {
    const world = await setup();
    expect(await access(world)).toEqual({ status: 200, invited: [], listed: 0 });
    await world.invite({ email: 'Friend@example.com ' });
    const { token } = await world.invite();
    expect(await access(world)).toEqual({ status: 200, invited: [friend.email], listed: 0 });

    await acceptInvitation(world.deps, token, friend.userId);
    expect(await access(world)).toEqual({ status: 200, invited: [], listed: 1 });
  });

  it.each<[string, (world: World) => unknown]>([
    ['the invitation is for another game', ({ invite }) => invite({ gameId: 'g-2' })],
    ['it has expired', ({ invite }) => invite({ nowMs: Date.now() - 73 * 60 * 60 * 1000 })],
    [
      'it was withdrawn',
      async ({ db, invite }) => {
        const { id } = await invite();
        db.update(invitations).set({ revokedAt: new Date().toISOString() }).where(eq(invitations.id, id)).run();
      },
    ],
  ])('leaves an address out when %s', async (_name, prepare) => {
    const world = await setup();
    await prepare(world);
    expect(await access(world)).toMatchObject({ invited: [] });
  });

  it('does not name an address twice that the list already holds', async () => {
    const world = await setup();
    world.db
      .insert(allowedUsers)
      .values({ email: friend.email, role: 'player', addedBy: host.userId, addedAt: new Date().toISOString() })
      .run();
    await world.invite();
    expect(await access(world)).toEqual({ status: 200, invited: [], listed: 1 });
  });

  it('tells nobody but the owner', async () => {
    const world = await setup();
    await world.invite();
    const refused = await access(world, stranger);
    expect(refused.status).not.toBe(200);
    expect(refused.invited).toBeUndefined();
  });
});
