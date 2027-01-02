import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { actorFromPrincipal } from '../src/accounts/actor.js';
import { acceptInvitation, createInvitation } from '../src/invites/invites.js';
import { createRoomInvitation } from '../src/rooms/rooms.js';
import { asUser, installUsers, makeApp, makeDeps, type TestUser } from './helpers.js';

const person = (name: string, role: Partial<Pick<TestUser, 'capability' | 'platformRole'>> = {}): TestUser => ({
  kind: 'user',
  userId: `u-${name}`,
  email: `${name}@example.com`,
  displayName: name,
  platformRole: 'none',
  capability: 'player',
  ...role,
});
const host = person('host', { capability: 'creator' });
const friend = person('friend');
const stranger = person('stranger');
const editor = person('editor', { capability: 'creator' });
const admin = person('admin', { platformRole: 'admin' });
const { allowedUsers, gameAccess, gameGrants, games, invitations, roomMembers, rooms, user } = schema;

/** The room of a private game, and a friend who is signed in but may not play that game yet. */
async function setup() {
  const deps = makeDeps();
  const now = new Date();
  const createdAt = now.toISOString();
  installUsers(deps, [host, friend, stranger, editor, admin]);
  for (const { userId, email, displayName } of [friend, stranger, editor]) {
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
  /** A link to the room that is for the friend alone, which opens no game. */
  const inviteToRoom = async () => (await createRoomInvitation(deps, host, 'room-1', { email: friend.email })).url;
  const { app } = await makeApp(deps);
  const join = async (reference: string) => {
    const response = await app.request(`/api/v1/join/${reference}`, { headers: asUser(friend.userId) });
    return { status: response.status, body: await response.json() };
  };
  const invite = ({ gameId = 'g-1', email = friend.email, nowMs = Date.now() } = {}) =>
    createInvitation(deps, actorFromPrincipal(host), { kind: 'play', email, gameId }, { nowMs, delivery: 'link' });
  const byLink = (link = url) => join(link.split('/').at(-1)!);
  return { db: deps.db, deps, invite, inviteToRoom, byLink, byCode: () => join(code!) };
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

  it('says so for a game that is not out yet too, which an opened invitation also lets the friend into', async () => {
    const { db, deps, invite, byLink } = await setup();
    db.update(games).set({ releaseState: 'coming_soon' }).run();
    expect(await byLink()).toEqual({ status: 403, body: { error: 'coming_soon' } });
    const { token } = await invite();
    expect(await byLink()).toEqual({ status: 403, body: { error: 'invite_unopened' } });

    await acceptInvitation(deps, token, friend.userId);
    expect(await byLink()).toMatchObject({ status: 200, body: { roomId: 'room-1' } });
  });

  it('answers as ever when the friend was only invited to the room, by the link itself', async () => {
    const { inviteToRoom, byLink } = await setup();
    expect(await byLink(await inviteToRoom())).toEqual({ status: 403, body: { error: 'private_game' } });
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
  const access = async ({ deps }: World) => {
    const { app } = await makeApp(deps);
    const response = await app.request('/api/v1/games/g-1/access', { headers: asUser(host.userId) });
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

  it('lets the owner take an open invitation back, and nobody else', async () => {
    const world = await setup();
    const { token } = await world.invite({ email: 'Friend@example.com' });
    await world.invite();
    await world.invite({ email: stranger.email });
    const { app } = await makeApp(world.deps);
    const path = `/api/v1/games/g-1/invited/${encodeURIComponent(friend.email)}`;
    const withdraw = async (by: TestUser) =>
      (await app.request(path, { method: 'DELETE', headers: asUser(by.userId) })).status;
    expect(await withdraw(stranger)).toBe(404);
    expect(await access(world)).toMatchObject({ invited: [friend.email, stranger.email] });
    expect(await withdraw(host)).toBe(204);
    expect(await access(world)).toMatchObject({ invited: [stranger.email] });
    await expect(acceptInvitation(world.deps, token, friend.userId)).rejects.toThrow();
    expect(await withdraw(host)).toBe(404);
  });

  it.each<[string, (world: World) => unknown]>([
    ['the invitation is for another game', ({ invite }) => invite({ gameId: 'g-2' })],
    ['it is only for a room of the game', ({ inviteToRoom }) => inviteToRoom()],
    ['it has expired', ({ invite }) => invite({ nowMs: Date.now() - 73 * 60 * 60 * 1000 })],
    [
      'it was withdrawn',
      async ({ db, invite }) => {
        const { id } = await invite();
        db.update(invitations).set({ revokedAt: new Date().toISOString() }).where(eq(invitations.id, id)).run();
      },
    ],
    [
      'it was opened, and an admin has removed the friend since',
      async ({ db, deps, invite }) => {
        await acceptInvitation(deps, (await invite()).token, friend.userId);
        db.delete(allowedUsers).where(eq(allowedUsers.email, friend.email)).run();
      },
    ],
  ])('leaves an address out when %s', async (_name, prepare) => {
    const world = await setup();
    await prepare(world);
    expect(await access(world)).toEqual({ status: 200, invited: [], listed: 0 });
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

  it('tells nobody but the owner, not even others who may open the game', async () => {
    const world = await setup();
    const { token } = await world.invite();
    await acceptInvitation(world.deps, token, friend.userId);
    await world.invite({ email: stranger.email });
    const edits = { gameId: 'g-1', email: editor.email, access: 'edit', updatedBy: host.userId } as const;
    world.db
      .insert(gameAccess)
      .values({ ...edits, updatedAt: new Date().toISOString() })
      .run();
    expect(await access(world)).toMatchObject({ status: 200, invited: [stranger.email] });

    const { app } = await makeApp(world.deps);
    for (const [reader, status, error] of [
      [friend, 403, 'not_owner'],
      [editor, 403, 'not_owner'],
      [admin, 403, 'not_owner'],
      [stranger, 404, 'game_not_found'],
    ] as const) {
      const response = await app.request('/api/v1/games/g-1/access', { headers: asUser(reader.userId) });
      expect({ reader: reader.displayName, status: response.status, body: await response.json() }).toEqual({
        reader: reader.displayName,
        status,
        body: { error },
      });
    }
  });
});

describe('an invitation to someone with an account, in the access list (#5123)', () => {
  it('marks someone the list already holds as invited until the invitation is opened or taken back', async () => {
    const world = await setup();
    world.db
      .insert(allowedUsers)
      .values({ email: friend.email, role: 'player', addedBy: host.userId, addedAt: new Date().toISOString() })
      .run();
    const { app } = await makeApp(world.deps);
    const marked = async () => {
      const response = await app.request('/api/v1/games/g-1/access', { headers: asUser(host.userId) });
      const { users } = (await response.json()) as { users: { email: string; invited?: true }[] };
      return users.find(({ email }) => email === friend.email)?.invited;
    };
    expect(await marked()).toBeUndefined();
    await world.invite();
    expect(await marked()).toBe(true);
    const path = `/api/v1/games/g-1/invited/${encodeURIComponent(friend.email)}`;
    expect((await app.request(path, { method: 'DELETE', headers: asUser(host.userId) })).status).toBe(204);
    expect(await marked()).toBeUndefined();
  });
});
