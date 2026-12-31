import { schema } from '@ogm/db';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { inspectGrant } from '../src/artifacts/grants.js';
import { buildReferences } from '../src/releases/gc.js';
import { createRoom, recordRoomEnded } from '../src/rooms/rooms.js';
import { asUser } from './helpers.js';
import { allowed, friend, host, refused, stranger, world } from './room-build-fixture.js';
import { ids, publish } from './release-fixtures.js';

/* #4206: a release must not break the rooms open on the version before. */

afterEach(() => vi.restoreAllMocks());

describe('a build with an open room on it (#4206)', () => {
  it('stays playable for the room after a new release, and for nobody else', async () => {
    const { deps, app, plays, openRoom, join } = await world();
    expect((await publish(app, ids.build2)).status).toBe(201);
    // Without a room the replaced build is refused as before.
    for (const who of [host, friend]) expect(await plays(who, ids.build)).toEqual(refused);
    const invite = await openRoom();

    // The host reloads the room's page: the room's build still loads.
    expect(await plays(host, ids.build)).toEqual(allowed);
    // A friend opens the invite after the release and gets the room's build.
    const joined = await join(friend, invite);
    expect(joined.status).toBe(200);
    expect(((await joined.json()) as { pin: { buildId: string } }).pin.buildId).toBe(ids.build);
    expect(await plays(friend, ids.build)).toEqual(allowed);
    // Without a seat the old build stays closed; the current one is untouched.
    expect(await plays(stranger, ids.build)).toEqual(refused);
    for (const who of [host, friend, stranger]) expect(await plays(who, ids.build2)).toEqual(allowed);
    expect(buildReferences(deps, ids.build)).toContain('open room');
  });

  it('starts no new room on the replaced build', async () => {
    const { deps, app, openRoom } = await world();
    await openRoom();
    expect((await publish(app, ids.build2)).status).toBe(201);
    const create = createRoom(
      deps,
      host,
      { gameId: ids.game, branchId: ids.main, buildId: ids.build, initialPhase: 'playing', maxPlayers: 3 },
      Date.now(),
      () => Promise.reject(new Error('no relay call expected')),
    );
    await expect(create).rejects.toMatchObject({ status: 409, code: 'room_build_unavailable' });
  });

  it('keeps an issued grant while the room is open and drops it, and the build, once the room ends', async () => {
    const { deps, app, clock, plays, openRoom, join } = await world();
    const invite = await openRoom();
    expect((await join(friend, invite)).status).toBe(200);
    // A player grant names the session it was issued in and rechecks it on every file.
    const at = new Date();
    deps.db
      .insert(schema.user)
      .values({
        id: friend.userId,
        email: friend.email,
        name: 'friend',
        emailVerified: true,
        createdAt: at,
        updatedAt: at,
      })
      .onConflictDoNothing()
      .run();
    deps.db
      .insert(schema.session)
      .values({
        id: `session-${friend.userId}`,
        userId: friend.userId,
        token: 'friend-token',
        expiresAt: new Date(Date.now() + 3_600_000),
        createdAt: at,
        updatedAt: at,
      })
      .run();
    deps.registry.principalResolvers.unshift(async (c) =>
      c.req.header('authorization') === 'Bearer friend-token' ? friend : null,
    );
    const access = await app.request(`/api/v1/games/${ids.game}/scene-access?build=${ids.build}`, {
      headers: asUser(friend.userId),
    });
    const { grant } = (await access.json()) as { grant: string };
    // Released past the grace window of a held grant (#2090), so only the room keeps it.
    clock.ago = 3 * 3_600_000;
    expect((await publish(app, ids.build2)).status).toBe(201);
    clock.ago = 0;
    expect(await plays(friend, ids.build)).toEqual(allowed);
    expect((await inspectGrant(deps, grant, ids.game, ids.build)).allowed).toBe(true);

    recordRoomEnded(deps, 'room-1', { reason: 'finished', endedAt: new Date().toISOString() });
    for (const who of [host, friend, stranger]) expect(await plays(who, ids.build)).toEqual(refused);
    expect((await inspectGrant(deps, grant, ids.game, ids.build)).allowed).toBe(false);
    expect(buildReferences(deps, ids.build)).not.toContain('open room');
  });
});

describe('who a room holds a replaced build for (#4206)', () => {
  it('drops a player the host removed from the room', async () => {
    const { deps, app, plays, openRoom, join } = await world();
    expect((await join(friend, await openRoom())).status).toBe(200);
    expect((await publish(app, ids.build2)).status).toBe(201);
    expect(await plays(friend, ids.build)).toEqual(allowed);
    deps.db.update(schema.roomMembers).set({ revokedAt: new Date().toISOString() }).run();
    expect(await plays(friend, ids.build)).toEqual(refused);
    expect(await plays(host, ids.build)).toEqual(allowed);
  });

  it('opens nothing through an editing room, whose build nobody checked', async () => {
    const { app, plays, openRoom } = await world();
    expect((await publish(app, ids.build2)).status).toBe(201);
    await openRoom('editing');
    expect(await plays(host, ids.build)).toEqual(refused);
  });

  it('is revoked at once when the game is taken down', async () => {
    const { deps, app, plays, openRoom } = await world();
    await openRoom();
    expect((await publish(app, ids.build2)).status).toBe(201);
    expect(await plays(host, ids.build)).toEqual(allowed);
    deps.db.update(schema.games).set({ delistedAt: new Date().toISOString() }).run();
    expect(await plays(host, ids.build)).toEqual(refused);
  });
});
