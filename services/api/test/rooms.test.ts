import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { verifyGrant } from '@ogm/room-protocol';
import { describe, expect, it, vi } from 'vitest';

import {
  createRoom,
  createRoomInvitation,
  freshRoomGrant,
  invalidateGameRoomAccess,
  joinRoom,
  recordRoomEnded,
  revokeRoomAccess,
} from '../src/rooms/rooms.js';
import { hashOf } from '../src/invites/tokens.js';
import { ensureMainBranch } from '../src/design/store.js';
import { asUser, installUsers, makeApp, makeDeps, type TestUser } from './helpers.js';

const now = '2026-11-01T00:00:00.000Z';
const nowMs = Date.parse(now);
const owner: TestUser = {
  kind: 'user',
  userId: 'u-owner',
  email: 'owner@example.com',
  displayName: 'Owner',
  platformRole: 'none',
  capability: 'creator',
};
const member: TestUser = {
  kind: 'user',
  userId: 'u-member',
  email: 'member@example.com',
  displayName: 'Member',
  platformRole: 'none',
  capability: 'player',
};
const other: TestUser = {
  kind: 'user',
  userId: 'u-other',
  email: 'other@example.com',
  displayName: 'Other',
  platformRole: 'none',
  capability: 'player',
};
const friend: TestUser = {
  kind: 'user',
  userId: 'u-friend',
  email: 'friend@example.com',
  displayName: 'Friend',
  platformRole: 'none',
  capability: 'player',
};

function setup() {
  const deps = makeDeps();
  installUsers(deps, [owner, member, other, friend]);
  deps.db
    .insert(schema.games)
    .values({
      id: 'g-1',
      ownerId: owner.userId,
      title: 'Castle Game',
      visibility: 'private',
      repoVisibility: 'private',
      createdAt: now,
    })
    .run();
  deps.db
    .insert(schema.gameEarlyAccess)
    .values([member, other, friend].map((user) => ({ gameId: 'g-1', userId: user.userId })))
    .run();
  return deps;
}

function createdRoomResponse(roomId = 'room-1') {
  return new Response(JSON.stringify({ roomId }), { status: 201, headers: { 'content-type': 'application/json' } });
}

/* The relay's answer for a room it still has, with the default (v1 host) options. */
function liveRoomOptions(rulesetHash = '') {
  return new Response(
    JSON.stringify({
      protocol: 1,
      mode: 'host',
      teams: 'none',
      spectators: 'off',
      pauseOnDisconnect: true,
      rulesetHash,
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

describe('room lifecycle service', () => {
  it('denies hidden users invitation joins and grant refreshes, and restores play access', async () => {
    const deps = setup();
    deps.db
      .insert(schema.user)
      .values({
        id: member.userId,
        email: member.email,
        name: member.displayName,
        emailVerified: true,
        createdAt: new Date(now),
        updatedAt: new Date(now),
      })
      .run();
    deps.db
      .insert(schema.rooms)
      .values({
        id: 'room-1',
        gameId: 'g-1',
        branchId: 'branch-1',
        buildId: 'build-1',
        ownerId: owner.userId,
        maxPlayers: 4,
        createdAt: now,
      })
      .run();
    const invitation = await createRoomInvitation(deps, owner, 'room-1', { email: member.email }, nowMs);
    const token = invitation.url.split('/').at(-1) ?? '';
    await joinRoom(deps, member, token, nowMs);
    deps.db
      .insert(schema.gameAccess)
      .values({ gameId: 'g-1', email: member.email, access: 'hide', updatedBy: owner.userId, updatedAt: now })
      .run();
    await expect(joinRoom(deps, member, token, nowMs)).rejects.toMatchObject({ status: 403, code: 'game_hidden' });
    await expect(freshRoomGrant(deps, member, 'room-1', nowMs)).rejects.toMatchObject({
      status: 403,
      code: 'game_hidden',
    });
    await expect(freshRoomGrant(deps, owner, 'room-1', nowMs)).resolves.toMatchObject({ roomId: 'room-1' });
    deps.db.update(schema.gameAccess).set({ access: 'play' }).run();
    await expect(freshRoomGrant(deps, member, 'room-1', nowMs)).resolves.toMatchObject({ roomId: 'room-1' });
  });

  it('requires the relay to invalidate each active game room', async () => {
    const deps = setup();
    deps.db
      .insert(schema.rooms)
      .values({
        id: 'room-1',
        gameId: 'g-1',
        branchId: 'branch-1',
        buildId: 'build-1',
        ownerId: owner.userId,
        maxPlayers: 4,
        createdAt: now,
      })
      .run();
    const relay = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    await expect(invalidateGameRoomAccess(deps, 'g-1', member.userId, relay)).rejects.toMatchObject({
      status: 503,
      code: 'rooms_unavailable',
    });
    await expect(invalidateGameRoomAccess(deps, 'g-1', member.userId, relay)).resolves.toBeUndefined();
    expect(relay.mock.calls[1]?.[0]).toContain('/internal/rooms/room-1/invalidate-user');
    expect(relay.mock.calls[1]?.[1]?.body).toBe(JSON.stringify({ userId: member.userId }));
  });
  it('creates one clamped room, persists it only after the relay succeeds, and signs an owner grant', async () => {
    const deps = setup();
    const relay = vi.fn<typeof fetch>().mockResolvedValue(createdRoomResponse());

    const created = await createRoom(
      deps,
      owner,
      { gameId: 'g-1', branchId: 'branch-1', buildId: 'build-1', maxPlayers: 99 },
      nowMs,
      relay,
    );

    expect(created).toMatchObject({
      roomId: 'room-1',
      pin: { gameId: 'g-1', branchId: 'branch-1', buildId: 'build-1' },
      roomsUrl: 'https://api.example.test:8443/ws/rooms',
    });
    expect(await verifyGrant(created.grant, deps.config.roomGrantSecret, nowMs)).toMatchObject({
      ok: true,
      grant: {
        sub: owner.userId,
        roomId: 'room-1',
        role: 'owner',
        name: 'Owner',
        iat: Math.floor(nowMs / 1000),
        exp: Math.floor(nowMs / 1000) + 600,
      },
    });
    expect(await relay.mock.calls[0]?.[1]?.body).toBe(
      JSON.stringify({ gameId: 'g-1', branchId: 'branch-1', buildId: 'build-1', ownerId: owner.userId, maxPlayers: 8 }),
    );
    expect(deps.db.select().from(schema.rooms).get()).toMatchObject({ id: 'room-1', maxPlayers: 8 });

    relay.mockResolvedValueOnce(liveRoomOptions());
    const reused = await createRoom(
      deps,
      owner,
      { gameId: 'g-1', branchId: 'branch-1', buildId: 'build-1' },
      nowMs,
      relay,
    );
    expect(reused.roomId).toBe('room-1');
    expect(relay).toHaveBeenCalledTimes(2);
    expect(relay.mock.calls[1]?.[0]).toContain('/internal/rooms/room-1/options');
  });

  it('ends a room the relay lost without its ended callback and creates a fresh one for the host', async () => {
    /* core #2370: a rooms-service restart dropped the host's open room; every later Create room reused the dead row,
       asked the relay for it and failed with 503, so that host could never host this game again. */
    const deps = setup();
    const relay = vi.fn<typeof fetch>().mockResolvedValueOnce(createdRoomResponse('room-1'));
    await createRoom(deps, owner, { gameId: 'g-1', branchId: 'branch-1', buildId: 'build-1' }, nowMs, relay);

    relay
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(createdRoomResponse('room-2'));
    const fresh = await createRoom(
      deps,
      owner,
      { gameId: 'g-1', branchId: 'branch-1', buildId: 'build-1', requireMatch: true },
      nowMs + 60_000,
      relay,
    );

    expect(fresh.roomId).toBe('room-2');
    const rows = deps.db.select().from(schema.rooms).all();
    expect(rows.find((row) => row.id === 'room-1')).toMatchObject({
      endedAt: new Date(nowMs + 60_000).toISOString(),
      endReason: 'relay_gone',
    });
    expect(rows.find((row) => row.id === 'room-2')).toMatchObject({ endedAt: null });
  });

  it('hosts a fresh play room after the host forfeits, while the remaining players retain their room', async () => {
    const deps = setup();
    const relay = vi.fn<typeof fetch>().mockResolvedValueOnce(createdRoomResponse('editor-room'));
    const pin = { gameId: 'g-1', branchId: 'branch-1', buildId: 'build-1' };
    await createRoom(deps, owner, pin, nowMs, relay);

    const play = { ...pin, initialPhase: 'playing' as const };
    relay.mockResolvedValueOnce(createdRoomResponse('first-play'));
    await expect(createRoom(deps, owner, play, nowMs, relay)).resolves.toMatchObject({ roomId: 'first-play' });
    expect(JSON.parse(String(relay.mock.calls[1]?.[1]?.body))).toMatchObject({ initialPhase: 'playing' });

    const options = await liveRoomOptions().json();
    relay
      .mockResolvedValueOnce(Response.json({ ...options, ownerCanRejoin: false }))
      .mockResolvedValueOnce(createdRoomResponse('next-play'));
    await expect(createRoom(deps, owner, play, nowMs + 1, relay)).resolves.toMatchObject({ roomId: 'next-play' });
    expect(deps.db.select().from(schema.rooms).where(eq(schema.rooms.id, 'first-play')).get()?.endedAt).toBeNull();
    relay.mockResolvedValueOnce(liveRoomOptions());
    await expect(createRoom(deps, owner, play, nowMs + 1, relay)).resolves.toMatchObject({ roomId: 'next-play' });
  });

  it('uses the playable build for a play room and leaves explicit editing rooms available for drafts', async () => {
    const deps = setup();
    deps.config.artifactReleaseGate = false;
    ensureMainBranch(deps.sqlite, 'g-1', { id: 'branch-1', now: new Date(now) });
    deps.db
      .insert(schema.builds)
      .values({
        id: 'published',
        gameId: 'g-1',
        branchId: 'branch-1',
        gitSha: 'a'.repeat(40),
        sdkVersion: '1.0.0',
        saveSchemaVersion: 1,
        achievementCatalogHash: 'b'.repeat(64),
        status: 'tested',
        artifact: 'present',
        artifactPath: '/artifacts/published',
        createdAt: now,
      })
      .run();
    deps.db.update(schema.branches).set({ latestBuildId: 'published' }).run();
    const relay = vi.fn<typeof fetch>().mockResolvedValueOnce(createdRoomResponse('draft-room'));
    const draft = { gameId: 'g-1', branchId: 'branch-1', buildId: 'draft' };
    await expect(createRoom(deps, owner, { ...draft, initialPhase: 'playing' }, nowMs, relay)).rejects.toMatchObject({
      status: 409,
      code: 'room_build_unavailable',
    });
    expect(relay).not.toHaveBeenCalled();
    await expect(createRoom(deps, owner, { ...draft, initialPhase: 'editing' }, nowMs, relay)).resolves.toMatchObject({
      roomId: 'draft-room',
      initialPhase: 'editing',
    });
  });

  it('creates a matching SDK room after a shell room chose different play options', async () => {
    const deps = setup();
    const relay = vi.fn<typeof fetch>().mockResolvedValueOnce(createdRoomResponse('shell-room'));
    const pin = { gameId: 'g-1', branchId: 'branch-1', buildId: 'build-1', initialPhase: 'playing' as const };
    await createRoom(deps, owner, pin, nowMs, relay);

    relay.mockResolvedValueOnce(liveRoomOptions()).mockResolvedValueOnce(createdRoomResponse('sdk-room'));
    const requested = { ...pin, rulesetHash: 'sdk-rules', requireMatch: true };
    await expect(createRoom(deps, owner, requested, nowMs, relay)).resolves.toMatchObject({ roomId: 'sdk-room' });

    relay.mockResolvedValueOnce(liveRoomOptions('sdk-rules'));
    await expect(createRoom(deps, owner, requested, nowMs, relay)).resolves.toMatchObject({ roomId: 'sdk-room' });
    expect(deps.db.select().from(schema.rooms).where(eq(schema.rooms.id, 'shell-room')).get()?.endedAt).toBeNull();
  });

  it('lets any player host their own room, invite, and get an owner grant only for it', async () => {
    /* Kevin, 2026-12-09: "any player can host and any other player can join". */
    const deps = setup();
    const relay = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(createdRoomResponse('room-owner'))
      .mockResolvedValueOnce(createdRoomResponse('room-member'));

    const ownerRoom = await createRoom(
      deps,
      owner,
      { gameId: 'g-1', branchId: 'branch-1', buildId: 'build-1' },
      nowMs,
      relay,
    );
    const memberRoom = await createRoom(
      deps,
      member,
      { gameId: 'g-1', branchId: 'branch-1', buildId: 'build-1' },
      nowMs,
      relay,
    );

    /* Two hosts on the same game branch get two rooms: one host never lands in another's party. */
    expect(ownerRoom.roomId).toBe('room-owner');
    expect(memberRoom.roomId).toBe('room-member');
    expect(JSON.parse(String(relay.mock.calls[1]?.[1]?.body))).toMatchObject({ ownerId: member.userId });
    expect(await verifyGrant(memberRoom.grant, deps.config.roomGrantSecret, nowMs)).toMatchObject({
      ok: true,
      grant: { sub: member.userId, role: 'owner', roomId: 'room-member' },
    });
    await expect(createRoomInvitation(deps, member, 'room-member', {}, nowMs)).resolves.toMatchObject({
      url: expect.stringContaining('/join/'),
    });
    await expect(freshRoomGrant(deps, member, 'room-member', nowMs)).resolves.toMatchObject({ roomId: 'room-member' });

    /* Hosting a room gives no say over anyone else's room, the game owner's included. */
    await expect(createRoomInvitation(deps, member, 'room-owner', {}, nowMs)).rejects.toMatchObject({
      status: 403,
      code: 'not_owner',
    });
    await expect(
      revokeRoomAccess(deps, member, 'room-owner', { userId: other.userId }, nowMs, relay),
    ).rejects.toMatchObject({ status: 403, code: 'not_owner' });
  });

  it('refuses a host who may not play the game, before contacting the relay', async () => {
    const deps = setup();
    const relay = vi.fn<typeof fetch>();
    deps.db.delete(schema.gameEarlyAccess).run();

    for (const host of [member, friend])
      await expect(
        createRoom(deps, host, { gameId: 'g-1', branchId: 'branch-1', buildId: 'build-1' }, nowMs, relay),
      ).rejects.toMatchObject({ status: 403, code: 'private_game' });
    expect(relay).not.toHaveBeenCalled();
  });

  it('refuses a room for a delisted listed game to anyone but its owner and admin', async () => {
    const deps = setup();
    const relay = vi.fn<typeof fetch>();
    deps.db
      .update(schema.games)
      .set({ visibility: 'listed', delistedAt: '2026-12-09T00:00:00.000Z' })
      .where(eq(schema.games.id, 'g-1'))
      .run();
    await expect(
      createRoom(deps, friend, { gameId: 'g-1', branchId: 'branch-1', buildId: 'build-1' }, nowMs, relay),
    ).rejects.toMatchObject({ status: 404, code: 'game_not_found' });
    expect(relay).not.toHaveBeenCalled();
  });

  it('coalesces concurrent creation for the same game branch', async () => {
    const deps = setup();
    let release: ((response: Response) => void) | undefined;
    const relay = vi.fn<typeof fetch>().mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          release = resolve;
        }),
    );

    const first = createRoom(deps, owner, { gameId: 'g-1', branchId: 'branch-1', buildId: 'build-1' }, nowMs, relay);
    const second = createRoom(deps, owner, { gameId: 'g-1', branchId: 'branch-1', buildId: 'build-1' }, nowMs, relay);
    await vi.waitFor(() => expect(relay).toHaveBeenCalledTimes(1));
    release?.(createdRoomResponse());

    await expect(Promise.all([first, second])).resolves.toMatchObject([{ roomId: 'room-1' }, { roomId: 'room-1' }]);
    expect(deps.db.select().from(schema.rooms).all()).toHaveLength(1);
  });

  it('waits ten seconds for the rooms service before answering unavailable', async () => {
    const deps = setup();
    const controller = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(controller.signal);
    const relay = vi.fn<typeof fetch>().mockImplementation(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        }),
    );

    try {
      const creation = createRoom(
        deps,
        owner,
        { gameId: 'g-1', branchId: 'branch-1', buildId: 'build-1' },
        nowMs,
        relay,
      );
      await vi.waitFor(() => expect(relay).toHaveBeenCalledOnce());
      controller.abort();

      await expect(creation).rejects.toMatchObject({ status: 503, code: 'rooms_unavailable' });
      expect(timeout).toHaveBeenCalledWith(10_000);
      expect(relay).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ signal: controller.signal }));
    } finally {
      timeout.mockRestore();
    }
  });

  it('does not persist a room when the relay is unavailable', async () => {
    const deps = setup();
    const relay = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 503 }));
    await expect(
      createRoom(deps, owner, { gameId: 'g-1', branchId: 'branch-1', buildId: 'build-1' }, nowMs, relay),
    ).rejects.toMatchObject({ status: 503, code: 'rooms_unavailable' });
    expect(deps.db.select().from(schema.rooms).all()).toEqual([]);
  });

  it('creates a seven-day hashed link and joins the same signed-in user idempotently', async () => {
    const deps = setup();
    deps.db
      .insert(schema.rooms)
      .values({
        id: 'room-1',
        gameId: 'g-1',
        branchId: 'branch-1',
        buildId: 'build-1',
        ownerId: owner.userId,
        maxPlayers: 4,
        createdAt: now,
      })
      .run();

    const invitation = await createRoomInvitation(deps, owner, 'room-1', { email: member.email }, nowMs);
    const token = invitation.url.split('/').at(-1) ?? '';
    expect(invitation.expiresAt).toBe('2026-11-08T00:00:00.000Z');
    expect(deps.db.select().from(schema.invitations).get()).toMatchObject({
      kind: 'room',
      email: member.email,
      tokenHash: hashOf(token),
    });
    expect(JSON.stringify(deps.db.select().from(schema.invitations).get())).not.toContain(token);

    deps.db.update(schema.games).set({ releaseState: 'coming_soon' }).run();
    deps.db.delete(schema.gameEarlyAccess).where(eq(schema.gameEarlyAccess.userId, member.userId)).run();
    await expect(joinRoom(deps, member, token, nowMs)).rejects.toMatchObject({ status: 403, code: 'coming_soon' });
    deps.db.insert(schema.gameEarlyAccess).values({ gameId: 'g-1', userId: member.userId }).run();
    const joined = await joinRoom(deps, member, token, nowMs);
    expect((await verifyGrant(joined.grant, deps.config.roomGrantSecret, nowMs)).ok).toBe(true);
    expect(deps.db.select().from(schema.roomMembers).get()).toMatchObject({
      roomId: 'room-1',
      userId: member.userId,
    });
    await expect(joinRoom(deps, member, token, nowMs)).resolves.toMatchObject({ roomId: 'room-1' });
    await expect(joinRoom(deps, friend, token, nowMs)).rejects.toMatchObject({
      status: 410,
      code: 'invite_gone',
    });
  });

  it('enforces bound-email and ended-room invitation constraints', async () => {
    const deps = setup();
    deps.db
      .insert(schema.rooms)
      .values({
        id: 'room-1',
        gameId: 'g-1',
        branchId: 'branch-1',
        buildId: 'build-1',
        ownerId: owner.userId,
        maxPlayers: 4,
        createdAt: now,
      })
      .run();

    // An open room link admits anyone who may play the game; there is no other gate.
    const openInvite = await createRoomInvitation(deps, owner, 'room-1', {}, nowMs);
    deps.db.delete(schema.gameEarlyAccess).where(eq(schema.gameEarlyAccess.userId, friend.userId)).run();
    await expect(joinRoom(deps, friend, openInvite.url.split('/').at(-1) ?? '', nowMs)).rejects.toMatchObject({
      status: 403,
      code: 'private_game',
    });
    deps.db.insert(schema.gameEarlyAccess).values({ gameId: 'g-1', userId: friend.userId }).run();
    await expect(joinRoom(deps, friend, openInvite.url.split('/').at(-1) ?? '', nowMs)).resolves.toMatchObject({
      roomId: 'room-1',
    });

    const boundInvite = await createRoomInvitation(deps, owner, 'room-1', { email: member.email }, nowMs);
    await expect(joinRoom(deps, other, boundInvite.url.split('/').at(-1) ?? '', nowMs)).rejects.toMatchObject({
      status: 403,
      code: 'invite_email_mismatch',
    });

    recordRoomEnded(deps, 'room-1', { reason: 'owner-closed', endedAt: '2026-11-01T00:05:00.000Z' });
    await expect(joinRoom(deps, member, boundInvite.url.split('/').at(-1) ?? '', nowMs)).rejects.toMatchObject({
      status: 410,
      code: 'room_ended',
    });
  });

  it('never limits a host’s room codes, and does not count them as invitations to an address', async () => {
    const deps = setup();
    deps.db
      .insert(schema.rooms)
      .values(
        Array.from({ length: 101 }, (_, index) => ({
          id: `room-${index + 1}`,
          gameId: 'g-1',
          branchId: 'branch-1',
          buildId: 'build-1',
          ownerId: owner.userId,
          createdAt: now,
        })),
      )
      .run();
    for (let room = 1; room <= 100; room += 1) await createRoomInvitation(deps, owner, `room-${room}`, {}, nowMs);
    for (let invite = 0; invite < 10; invite += 1) {
      await createRoomInvitation(deps, owner, 'room-1', { email: member.email }, nowMs);
    }
    await expect(createRoomInvitation(deps, owner, 'room-1', { email: member.email }, nowMs)).rejects.toMatchObject({
      status: 429,
      code: 'invite_rate_limited',
    });
    const last = await createRoomInvitation(deps, owner, 'room-101', {}, nowMs);
    expect(last.code).toMatch(/^\d{4}$/);
    await expect(createRoomInvitation(deps, owner, 'room-101', {}, nowMs)).resolves.toEqual(last);
  });

  it('keeps the codes of a host’s 20 newest rooms, a room with a guest longest, and every link working', async () => {
    const deps = setup();
    const room = (index: number, ownerId = owner.userId) => ({
      id: `${ownerId}-${index}`,
      gameId: 'g-1',
      branchId: 'branch-1',
      buildId: 'build-1',
      ownerId,
      createdAt: now,
    });
    deps.db
      .insert(schema.rooms)
      .values([...Array.from({ length: 42 }, (_, index) => room(index + 1)), room(1, member.userId)])
      .run();
    const share = (index: number, host = owner) =>
      createRoomInvitation(deps, host, `${host.userId}-${index}`, {}, nowMs);
    const codes = () =>
      deps.db
        .select({ roomId: schema.invitations.roomId, code: schema.invitations.roomCode })
        .from(schema.invitations)
        .all()
        .flatMap(({ roomId, code }) => (code ? [roomId] : []));
    const other = await share(1, member);
    const first = await share(1);
    const second = await share(2);
    // Every share has the same time here. Somebody joins the first room.
    await joinRoom(deps, member, first.code!, nowMs);
    for (let index = 3; index <= 21; index += 1) await share(index);
    expect(codes()).toHaveLength(21);
    expect(codes()).not.toContain(`${owner.userId}-2`);
    expect(codes()).toEqual(expect.arrayContaining([`${owner.userId}-1`, `${owner.userId}-3`, `${member.userId}-1`]));
    // The digits of the second room are free again, and its link still opens it.
    await expect(joinRoom(deps, member, second.url.split('/').at(-1)!, nowMs)).resolves.toMatchObject({
      roomId: `${owner.userId}-2`,
    });
    for (let index = 22; index <= 42; index += 1) await share(index);
    expect(codes()).toHaveLength(21);
    expect(codes()).toEqual(expect.arrayContaining([`${owner.userId}-1`, `${owner.userId}-42`]));
    await expect(share(1)).resolves.toEqual(first);
    await expect(share(1, member)).resolves.toEqual(other);
  });

  it('refreshes grants, revokes access downstream-first, and records room end callbacks idempotently', async () => {
    const deps = setup();
    deps.db
      .insert(schema.rooms)
      .values({
        id: 'room-1',
        gameId: 'g-1',
        branchId: 'branch-1',
        buildId: 'build-1',
        ownerId: owner.userId,
        maxPlayers: 4,
        createdAt: now,
      })
      .run();
    deps.db.insert(schema.roomMembers).values({ roomId: 'room-1', userId: member.userId, joinedAt: now }).run();

    await expect(freshRoomGrant(deps, member, 'room-1', nowMs)).resolves.toMatchObject({ roomId: 'room-1' });
    deps.db.delete(schema.gameEarlyAccess).where(eq(schema.gameEarlyAccess.userId, member.userId)).run();
    await expect(freshRoomGrant(deps, member, 'room-1', nowMs)).rejects.toMatchObject({
      status: 403,
      code: 'private_game',
    });
    deps.db.insert(schema.gameEarlyAccess).values({ gameId: 'g-1', userId: member.userId }).run();
    await expect(freshRoomGrant(deps, other, 'room-1', nowMs)).rejects.toMatchObject({
      status: 403,
      code: 'not_room_member',
    });
    const relay = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }));
    await revokeRoomAccess(deps, owner, 'room-1', { userId: member.userId }, nowMs, relay);
    expect(deps.db.select().from(schema.roomMembers).get()?.revokedAt).toBe(now);
    await expect(freshRoomGrant(deps, member, 'room-1', nowMs)).rejects.toMatchObject({
      status: 403,
      code: 'not_room_member',
    });
    expect(relay).toHaveBeenCalledWith(
      'http://127.0.0.1:4302/internal/rooms/room-1/revoke',
      expect.objectContaining({ method: 'POST' }),
    );

    recordRoomEnded(deps, 'room-1', { reason: 'owner-closed', endedAt: '2026-11-01T00:05:00.000Z' });
    recordRoomEnded(deps, 'room-1', { reason: 'idle', endedAt: '2026-11-01T00:06:00.000Z' });
    expect(deps.db.select().from(schema.rooms).get()).toMatchObject({
      endedAt: '2026-11-01T00:05:00.000Z',
      endReason: 'owner-closed',
    });
  });

  it('mounts room creation, direct join, and fresh grant routes', async () => {
    const deps = setup();
    const relay = vi.spyOn(globalThis, 'fetch').mockResolvedValue(createdRoomResponse());

    try {
      const { app } = await makeApp(deps);
      const created = await app.request('/api/v1/games/g-1/rooms', {
        method: 'POST',
        headers: { ...asUser(owner.userId), 'content-type': 'application/json' },
        body: JSON.stringify({ branchId: 'branch-1', buildId: 'build-1', maxPlayers: 4 }),
      });
      expect(created.status).toBe(201);
      expect(created.headers.get('cache-control')).toBe('no-store');
      expect(await created.json()).toMatchObject({
        roomId: 'room-1',
        pin: { gameId: 'g-1', branchId: 'branch-1', buildId: 'build-1' },
        grant: expect.any(String),
      });

      relay.mockResolvedValueOnce(liveRoomOptions());
      const duplicate = await app.request('/api/v1/games/g-1/rooms', {
        method: 'POST',
        headers: { ...asUser(owner.userId), 'content-type': 'application/json' },
        body: JSON.stringify({ branchId: 'branch-1', buildId: 'build-1', maxPlayers: 2, requireMatch: true }),
      });
      expect(duplicate.status).toBe(409);

      relay.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            protocol: 1,
            mode: 'host',
            teams: 'none',
            spectators: 'off',
            pauseOnDisconnect: true,
            rulesetHash: 'other',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );
      const differentRules = await app.request('/api/v1/games/g-1/rooms', {
        method: 'POST',
        headers: { ...asUser(owner.userId), 'content-type': 'application/json' },
        body: JSON.stringify({ branchId: 'branch-1', buildId: 'build-1', maxPlayers: 4, requireMatch: true }),
      });
      expect(differentRules.status).toBe(409);
      relay.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            protocol: 1,
            mode: 'host',
            teams: 'none',
            spectators: 'off',
            pauseOnDisconnect: true,
            rulesetHash: '',
          }),
          {
            status: 200,
            headers: { 'content-type': 'application/json' },
          },
        ),
      );
      const retry = await app.request('/api/v1/games/g-1/rooms', {
        method: 'POST',
        headers: { ...asUser(owner.userId), 'content-type': 'application/json' },
        body: JSON.stringify({ branchId: 'branch-1', buildId: 'build-1', maxPlayers: 4, requireMatch: true }),
      });
      expect(retry.status).toBe(201);
      expect(await retry.json()).toMatchObject({ roomId: 'room-1' });

      const inviteResponse = await app.request('/api/v1/rooms/room-1/invites', {
        method: 'POST',
        headers: { ...asUser(owner.userId), 'content-type': 'application/json' },
        body: JSON.stringify({}),
      });
      const invite = (await inviteResponse.json()) as { url: string; code: string };
      expect(inviteResponse.headers.get('cache-control')).toBe('no-store');
      expect(invite.code).toMatch(/^\d{4}$/);
      const token = invite.url.split('/').at(-1) ?? '';
      // A link made on a preview opens that preview; any other host in the header leads to the public app.
      deps.config.previewOrigins = ['https://preview.example.test'];
      for (const [host, origin] of [
        ['preview.example.test', 'https://preview.example.test'],
        ['elsewhere.example.test', deps.config.appOrigin],
      ] as const) {
        const answer = await app.request('/api/v1/rooms/room-1/invites', {
          method: 'POST',
          headers: { ...asUser(owner.userId), 'content-type': 'application/json', 'x-forwarded-host': host },
          body: JSON.stringify({}),
        });
        expect(((await answer.json()) as { url: string }).url).toBe(`${origin.replace(/\/$/, '')}/join/${token}`);
      }

      for (const query of [
        'gameId=wrong&branchId=branch-1&buildId=build-1',
        'gameId=g-1&branchId=wrong&buildId=build-1',
        'gameId=g-1&branchId=branch-1&buildId=wrong',
      ]) {
        const mismatch = await app.request(`/api/v1/join/${token}?${query}`, { headers: asUser(member.userId) });
        expect(mismatch.status).toBe(409);
        expect(deps.db.select().from(schema.invitations).get()?.acceptedAt).toBeNull();
        expect(deps.db.select().from(schema.roomMembers).all()).toEqual([]);
      }

      const joined = await app.request(`/api/v1/join/${token}?gameId=g-1&branchId=branch-1&buildId=build-1`, {
        headers: asUser(member.userId),
      });
      expect(joined.status).toBe(200);
      expect(joined.headers.get('cache-control')).toBe('no-store');
      expect(await joined.json()).toMatchObject({ roomId: 'room-1', grant: expect.any(String) });

      const byCode = await app.request(`/api/v1/join/${invite.code}`, { headers: asUser(other.userId) });
      expect(byCode.status).toBe(200);
      expect(await byCode.json()).toMatchObject({ roomId: 'room-1', grant: expect.any(String) });
      expect(await createRoomInvitation(deps, owner, 'room-1', {})).toEqual(invite);

      const byLinkAgain = await app.request(`/api/v1/join/${token}`, { headers: asUser(friend.userId) });
      expect(byLinkAgain.status).toBe(200);

      const refreshed = await app.request('/api/v1/rooms/room-1/grant', {
        headers: asUser(member.userId),
      });
      expect(refreshed.status).toBe(200);
      expect(refreshed.headers.get('cache-control')).toBe('no-store');
      expect(await refreshed.json()).toMatchObject({ roomId: 'room-1', grant: expect.any(String) });
    } finally {
      relay.mockRestore();
    }
  });

  it('requires authentication and rate-limits join-token enumeration per IP', async () => {
    const deps = setup();
    const { app } = await makeApp(deps);

    const unauthenticated = await app.request('/api/v1/join/unknown');
    expect(unauthenticated.status).toBe(401);

    const headers = {
      ...asUser(member.userId),
      'x-forwarded-for': '198.51.100.8',
    };
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const response = await app.request(`/api/v1/join/unknown-${attempt}`, { headers });
      expect(response.status).toBe(410);
    }
    const throttled = await app.request('/api/v1/join/unknown-10', { headers });
    expect(throttled.status).toBe(429);
    expect(await throttled.json()).toEqual({ error: 'rate_limited' });
  });

  it('rate-limits code lookup per account across IP changes', async () => {
    const deps = setup();
    const { app } = await makeApp(deps);
    const joinByCode = (attempt: number) =>
      app.request('/api/v1/join/0123', {
        headers: { ...asUser(member.userId), 'x-forwarded-for': `198.51.100.${attempt + 1}` },
      });
    for (let attempt = 0; attempt < 10; attempt += 1) expect((await joinByCode(attempt)).status).toBe(410);
    expect((await joinByCode(10)).status).toBe(429);
  });

  it('mounts owner invite/revoke routes and authenticates the room-ended callback separately', async () => {
    const deps = setup();
    deps.db
      .insert(schema.rooms)
      .values({
        id: 'room-1',
        gameId: 'g-1',
        branchId: 'branch-1',
        buildId: 'build-1',
        ownerId: owner.userId,
        maxPlayers: 4,
        createdAt: now,
      })
      .run();
    deps.db.insert(schema.roomMembers).values({ roomId: 'room-1', userId: member.userId, joinedAt: now }).run();
    const relay = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }));
    try {
      const { app } = await makeApp(deps);

      const invitation = await app.request('/api/v1/rooms/room-1/invites', {
        method: 'POST',
        headers: { ...asUser(owner.userId), 'content-type': 'application/json' },
        body: JSON.stringify({}),
      });
      expect(invitation.status).toBe(201);
      expect(await invitation.json()).toMatchObject({
        url: expect.stringContaining('/join/'),
        expiresAt: expect.any(String),
      });

      expect(
        (
          await app.request('/api/v1/rooms/room-1/revoke', {
            method: 'POST',
            headers: { ...asUser(member.userId), 'content-type': 'application/json' },
            body: JSON.stringify({ userId: member.userId }),
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await app.request('/api/v1/rooms/room-1/revoke', {
            method: 'POST',
            headers: { ...asUser(owner.userId), 'content-type': 'application/json' },
            body: JSON.stringify({ userId: member.userId }),
          })
        ).status,
      ).toBe(204);
      expect(relay).toHaveBeenCalled();

      const body = JSON.stringify({ reason: 'owner-closed', endedAt: '2026-11-01T00:05:00.000Z' });
      expect(
        (
          await app.request('/internal/rooms/room-1/ended', {
            method: 'POST',
            headers: { authorization: 'Bearer wrong', 'content-type': 'application/json' },
            body,
          })
        ).status,
      ).toBe(401);
      const authenticatedHeaders = {
        authorization: `Bearer ${deps.config.roomsInternalSecret}`,
        'content-type': 'application/json',
      };
      expect(
        (await app.request('/internal/rooms/room-1/ended', { method: 'POST', headers: authenticatedHeaders, body }))
          .status,
      ).toBe(204);
      const repeatedBody = JSON.stringify({ reason: 'idle', endedAt: '2026-11-01T00:06:00.000Z' });
      expect(
        (
          await app.request('/internal/rooms/room-1/ended', {
            method: 'POST',
            headers: authenticatedHeaders,
            body: repeatedBody,
          })
        ).status,
      ).toBe(204);
      expect(deps.db.select().from(schema.rooms).get()).toMatchObject({
        endedAt: '2026-11-01T00:05:00.000Z',
        endReason: 'owner-closed',
      });
    } finally {
      relay.mockRestore();
    }
  });
});
