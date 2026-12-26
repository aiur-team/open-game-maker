import { schema } from '@ogm/db';
import { verifyGrant } from '@ogm/room-protocol';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { mintClaimToken } from '../src/devices/pairing.js';
import { revokeDevice } from '../src/devices/store.js';
import { invalidateDeviceRoomAccess } from '../src/rooms/device.js';
import { createRoom, createRoomInvitation, freshRoomGrant } from '../src/rooms/rooms.js';
import { asUser, installUsers, makeApp, makeDeps, seedAccounts, type TestUser } from './helpers.js';

const stamp = '2026-12-14T00:00:00.000Z';
const owner: TestUser = {
  kind: 'user',
  userId: 'test-room-owner',
  email: 'room-owner@example.test',
  displayName: 'Test owner',
  platformRole: 'none',
  capability: 'creator',
};
const member: TestUser = {
  kind: 'user',
  userId: 'test-room-member',
  email: 'room-member@example.test',
  displayName: 'Test member',
  platformRole: 'none',
  capability: 'player',
};
const deviceId = 'dev_01JF0000000000000000000000';

afterEach(() => vi.unstubAllGlobals());

async function fixture() {
  const deps = makeDeps();
  seedAccounts(deps, [owner, member]);
  installUsers(deps, [owner, member]);
  deps.db
    .insert(schema.games)
    .values({
      id: 'g-1',
      ownerId: owner.userId,
      title: 'Fixture game',
      visibility: 'private',
      repoVisibility: 'private',
      createdAt: stamp,
    })
    .run();
  deps.db.insert(schema.gameEarlyAccess).values({ gameId: 'g-1', userId: member.userId }).run();
  let rooms = 0;
  const options = { protocol: 2, mode: 'host', teams: 'none', spectators: 'off', pauseOnDisconnect: true };
  const relay = vi.fn(async (url: string | URL | Request) => {
    if (String(url).endsWith('/internal/rooms')) {
      return Response.json({ roomId: `room-${(rooms += 1)}` }, { status: 201 });
    }
    if (String(url).endsWith('/options')) return Response.json({ ...options, rulesetHash: '', ownerCanRejoin: true });
    return new Response(null, { status: 204 });
  });
  vi.stubGlobal('fetch', relay);
  const { app } = await makeApp(deps);

  const { claimToken } = mintClaimToken(deps, { userId: member.userId, gameIds: ['g-1'] });
  const claim = await app.request('/api/v1/devices/pair/claim', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      claimToken,
      deviceId,
      publicKey: Buffer.alloc(32, 7).toString('base64url'),
      name: 'Test handheld',
      kind: 'miyoo',
      runtime: '0.3.0',
    }),
  });
  const { deviceToken } = (await claim.json()) as { deviceToken: string };
  const asDevice = { authorization: `Bearer ${deviceToken}` };

  const send = (path: string, headers: Record<string, string>, body?: unknown, method?: string) =>
    app.request(`/api/v1${path}`, {
      method: method ?? (body === undefined ? 'GET' : 'POST'),
      headers: { ...headers, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const hostRoom = async (input: { initialPhase: 'playing' | 'editing'; protocol?: 2 }) => {
    const room = await createRoom(deps, owner, { gameId: 'g-1', branchId: 'main', buildId: 'build-1', ...input });
    const invitation = await createRoomInvitation(deps, owner, room.roomId, {});
    return { roomId: room.roomId, token: invitation.url.split('/').at(-1)! };
  };
  const claimsOf = async (response: Response) => {
    expect(response.status).toBeLessThan(300);
    const { grant } = (await response.json()) as { grant: string };
    expect(grant).not.toContain(deviceToken);
    const verified = await verifyGrant(grant, deps.config.roomGrantSecret);
    if (!verified.ok) throw new Error(verified.code);
    return verified.grant;
  };
  const members = () => deps.db.select().from(schema.roomMembers).where(eq(schema.roomMembers.userId, member.userId));
  return { deps, relay, send, asDevice, hostRoom, claimsOf, members };
}

const deviceClaims = { sub: member.userId, role: 'player', gameId: 'g-1', buildId: 'build-1', deviceId };

describe('a paired device in online rooms', () => {
  it('joins and refreshes a match with a grant bound to the room, build and device', async () => {
    const { send, asDevice, hostRoom, claimsOf } = await fixture();
    const { roomId, token } = await hostRoom({ initialPhase: 'playing', protocol: 2 });

    expect(await claimsOf(await send(`/join/${token}`, asDevice))).toMatchObject({ ...deviceClaims, roomId });
    expect(await claimsOf(await send(`/rooms/${roomId}/grant`, asDevice))).toMatchObject({ ...deviceClaims, roomId });
    const browser = await claimsOf(await send(`/join/${token}`, asUser(member.userId)));
    expect(browser.sub).toBe(member.userId);
    expect(browser).not.toHaveProperty('deviceId');
    expect(browser).not.toHaveProperty('buildId');
  });

  it('hosts a protocol-2 match and no other kind of room', async () => {
    const { send, asDevice, claimsOf } = await fixture();
    const create = (body: object) =>
      send('/games/g-1/rooms', asDevice, { branchId: 'main', buildId: 'build-1', ...body });

    for (const body of [{}, { initialPhase: 'editing', protocol: 2 }, { initialPhase: 'playing' }]) {
      expect((await create(body)).status).toBe(403);
    }
    expect(await claimsOf(await create({ initialPhase: 'playing', protocol: 2 }))).toMatchObject({
      ...deviceClaims,
      role: 'owner',
    });
  });

  it('stays out of editor rooms, play invitations and room administration', async () => {
    const { deps, send, asDevice, hostRoom, members } = await fixture();
    const match = await hostRoom({ initialPhase: 'playing', protocol: 2 });
    expect((await send(`/join/${match.token}`, asDevice)).status).toBe(200);
    deps.db.delete(schema.roomMembers).where(eq(schema.roomMembers.userId, member.userId)).run();
    const editor = await hostRoom({ initialPhase: 'editing' });

    expect((await send(`/join/${editor.token}`, asDevice)).status).toBe(403);
    expect(members().all()).toEqual([]);
    expect((await send(`/join/${editor.token}`, asUser(member.userId))).status).toBe(200);
    expect((await send(`/rooms/${editor.roomId}/grant`, asDevice)).status).toBe(403);
    expect((await send(`/rooms/${editor.roomId}/invites`, asDevice, {})).status).toBe(403);
    expect((await send(`/rooms/${editor.roomId}/revoke`, asDevice, { userId: owner.userId })).status).toBe(403);

    // An invitation to an address keeps the long link, as every play invitation does.
    const invitation = await createRoomInvitation(deps, owner, editor.roomId, { email: member.email });
    deps.db.update(schema.invitations).set({ kind: 'play', roomId: null }).run();
    expect((await send(`/join/${invitation.url.split('/').at(-1)!}`, asDevice)).status).toBe(403);
  });

  it('gets no grant without the account’s membership and play access', async () => {
    const { deps, send, asDevice, hostRoom } = await fixture();
    const { roomId, token } = await hostRoom({ initialPhase: 'playing', protocol: 2 });

    expect((await send(`/rooms/${roomId}/grant`, asDevice)).status).toBe(403);
    deps.db.delete(schema.gameEarlyAccess).run();
    expect((await send(`/join/${token}`, asDevice)).status).toBe(403);

    deps.db.insert(schema.gameEarlyAccess).values({ gameId: 'g-1', userId: member.userId }).run();
    expect((await send(`/join/${token}`, asDevice)).status).toBe(200);
    deps.db.delete(schema.gameEarlyAccess).run();
    expect((await send(`/rooms/${roomId}/grant`, asDevice)).status).toBe(403);
  });

  it('cuts off a removed device everywhere while the account’s browser keeps its membership', async () => {
    const { deps, relay, send, asDevice, hostRoom, members } = await fixture();
    const { roomId, token } = await hostRoom({ initialPhase: 'playing', protocol: 2 });
    expect((await send(`/join/${token}`, asDevice)).status).toBe(200);
    const remove = () => send(`/me/devices/${deviceId}`, asUser(member.userId), undefined, 'DELETE');

    relay.mockResolvedValueOnce(new Response(null, { status: 500 }));
    expect((await remove()).status).toBe(503);
    relay.mockClear();
    expect((await remove()).status).toBe(204);
    expect(relay.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual([
      `/internal/devices/${deviceId}/revoke`,
    ]);

    expect((await send(`/join/${token}`, asDevice)).status).toBe(401);
    expect((await send(`/rooms/${roomId}/grant`, asDevice)).status).toBe(401);
    expect((await send(`/rooms/${roomId}/grant`, asUser(member.userId))).status).toBe(200);
    expect(members().all()).toMatchObject([{ revokedAt: null }]);
    /* A request that authenticated just before the removal still signs nothing. */
    await expect(freshRoomGrant(deps, { ...member, deviceId }, roomId)).rejects.toMatchObject({ status: 401 });
  });
});

describe('a paired device in online rooms, beyond the first join', () => {
  it('loses fresh grants with the account’s play access, even for a creator account', async () => {
    const { deps, send, asDevice, hostRoom } = await fixture();
    installUsers(deps, [owner, { ...member, capability: 'creator' }]);
    const { roomId, token } = await hostRoom({ initialPhase: 'playing', protocol: 2 });
    expect((await send(`/join/${token}`, asDevice)).status).toBe(200);

    deps.db.delete(schema.gameEarlyAccess).run();
    expect((await send(`/rooms/${roomId}/grant`, asDevice)).status).toBe(403);
  });

  it('is never handed an older match with other options', async () => {
    const { send, asDevice } = await fixture();
    const create = (maxPlayers: number) =>
      send('/games/g-1/rooms', asDevice, {
        branchId: 'main',
        buildId: 'build-1',
        initialPhase: 'playing',
        protocol: 2,
        maxPlayers,
      });

    const roomIdFor = async (maxPlayers: number) =>
      ((await (await create(maxPlayers)).json()) as { roomId: string }).roomId;
    const first = await roomIdFor(4);
    expect(await roomIdFor(4)).toBe(first);
    expect(await roomIdFor(2)).not.toBe(first);
  });

  it('is evicted from a room its account hosts, retrying until rooms answers', async () => {
    const { deps, relay, send, asDevice } = await fixture();
    const body = { branchId: 'main', buildId: 'build-1', initialPhase: 'playing', protocol: 2 };
    expect((await send('/games/g-1/rooms', asDevice, body)).status).toBe(201);
    revokeDevice(deps.db, member.userId, deviceId);
    relay.mockClear();
    relay.mockResolvedValueOnce(new Response(null, { status: 500 }));

    vi.useFakeTimers();
    try {
      await expect(invalidateDeviceRoomAccess(deps, member.userId, deviceId, relay)).rejects.toMatchObject({
        status: 503,
      });
      await vi.advanceTimersByTimeAsync(2_000);
    } finally {
      vi.useRealTimers();
    }
    expect(relay).toHaveBeenCalledTimes(2);
  });
});
