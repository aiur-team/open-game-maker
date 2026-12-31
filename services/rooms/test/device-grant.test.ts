import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { LIMITS } from '@ogm/contracts';
import { signGrant } from '@ogm/room-protocol';

import {
  GRANT_SECRET,
  INTERNAL_SECRET,
  connect,
  newRoom,
  rejectionCode,
  startHarness,
  waitFor,
  type Harness,
} from './helpers.js';
import type { GameRoom } from '../src/game-room.js';

const match = { protocol: 2, initialPhase: 'playing' } as const;

async function deviceOptions(
  room: GameRoom,
  userId: string,
  deviceId: string,
  claims: { roomId?: string; buildId?: string; nowMs?: number; ttlSec?: number; role?: 'owner' | 'player' } = {},
) {
  const grant = await signGrant(
    {
      sub: userId,
      roomId: claims.roomId ?? room.roomId,
      gameId: room.state.pin.gameId,
      role: claims.role ?? 'player',
      name: userId,
      deviceId,
      buildId: claims.buildId ?? room.state.pin.buildId,
      ...(claims.ttlSec === undefined ? {} : { ttlSec: claims.ttlSec }),
    },
    GRANT_SECRET,
    claims.nowMs,
  );
  return { grant, buildId: room.state.pin.buildId, protocol: room.state.protocol };
}

const join = (harness: Harness, room: GameRoom, options: object) =>
  harness.testServer.sdk.joinById(room.roomId, options);
const seatUsers = (room: GameRoom) => [...room.state.seats].map((seat) => seat.userId).filter(Boolean);
const revoke = (harness: Harness, deviceId: string, secret = INTERNAL_SECRET) =>
  harness.app.request(`/internal/devices/${deviceId}/revoke`, {
    method: 'POST',
    headers: { authorization: `Bearer ${secret}` },
  });

let harness: Harness;

beforeAll(async () => {
  harness = await startHarness();
});

afterEach(async () => {
  await harness.testServer.cleanup();
});

afterAll(async () => {
  await harness.testServer.shutdown();
});

describe('paired device grants', () => {
  it('seats the account once, and only for an unexpired grant for this room and build', async () => {
    const room = await newRoom(harness.testServer, match);
    const expired = await deviceOptions(room, 'player', 'dev_bad', {
      nowMs: Date.now() - (LIMITS.grantTtlSec + 60) * 1_000,
      ttlSec: 1,
    });
    const wrongRoom = await deviceOptions(room, 'player', 'dev_bad', { roomId: 'another-room' });
    const wrongBuild = await deviceOptions(room, 'player', 'dev_bad', { buildId: 'sha256:other' });

    expect(await rejectionCode(join(harness, room, expired))).toBe('GRANT_EXPIRED');
    expect(await rejectionCode(join(harness, room, wrongRoom))).toBe('GRANT_INVALID');
    expect(await rejectionCode(join(harness, room, wrongBuild))).toBe('BUILD_MISMATCH');
    expect(seatUsers(room)).toEqual([]);

    /* A valid grant then takes the account's one seat, shared with its browser session. */
    const device = await join(harness, room, await deviceOptions(room, 'player', 'dev_seat'));
    expect((await device.waitForMessage('welcome')).you).toMatchObject({ userId: 'player', seat: 0 });
    await connect(harness.testServer, room, 'player', 'player');
    expect(seatUsers(room)).toEqual(['player']);
  });

  it.each([
    ['an editor room', { protocol: 2, initialPhase: 'editing' }],
    ['a protocol-1 room', { protocol: 1, initialPhase: 'playing' }],
  ] as const)('keeps a device out of %s', async (_name, options) => {
    const room = await newRoom(harness.testServer, options);

    expect(await rejectionCode(join(harness, room, await deviceOptions(room, 'player', 'dev_edit')))).toBe(
      'GRANT_INVALID',
    );
    expect(room.state.members.size).toBe(0);
  });

  it('never gives a device the editor session, even when its account owns the room', async () => {
    const room = await newRoom(harness.testServer, match);
    const device = await join(harness, room, await deviceOptions(room, 'owner', 'dev_host', { role: 'owner' }));
    await device.waitForMessage('welcome');
    device.send('phase', { to: 'editing' });
    await waitFor(() => room.droppedCounts.phase === 1, 'phase refused');

    expect(room.state.editorSessionId).toBeUndefined();
    expect(room.state.phase).toBe('playing');

    const browser = await connect(harness.testServer, room, 'owner', 'owner');
    await browser.leave();
    await waitFor(() => room.clients.length === 1, 'browser left');
    expect(room.state.editorSessionId).toBeUndefined();
  });
});

describe('removing a paired device or leaving play', () => {
  it('evicts a removed device, refuses its old grants and keeps the account’s browser and seat', async () => {
    const room = await newRoom(harness.testServer, match);
    const early = await deviceOptions(room, 'player', 'dev_gone');
    const device = await join(harness, room, await deviceOptions(room, 'player', 'dev_gone'));
    await device.waitForMessage('welcome');
    await connect(harness.testServer, room, 'player', 'player');
    const ended = device.waitForMessage('ended');

    expect((await revoke(harness, 'dev_gone', 'wrong-secret')).status).toBe(401);
    expect((await revoke(harness, 'dev_gone')).status).toBe(204);
    expect(await ended).toEqual({ reason: 'revoked' });
    await waitFor(() => room.clients.length === 1, 'device disconnected');
    expect(room.state.seats[0]).toMatchObject({ userId: 'player', connected: true, forfeited: false });
    expect(await rejectionCode(join(harness, room, early))).toBe('GRANT_REVOKED');

    const repaired = await deviceOptions(room, 'player', 'dev_gone', { nowMs: Date.now() + 2_000 });
    await (await join(harness, room, repaired)).waitForMessage('welcome');
  });

  it('evicts an ended agent and refuses its old grants, but keeps its owner and other agents', async () => {
    const room = await newRoom(harness.testServer, { initialPhase: 'editing' });
    const agentOptions = async (agentId: string) => ({
      grant: await signGrant(
        {
          ...{ sub: 'owner', roomId: room.roomId, gameId: room.state.pin.gameId, role: 'owner', name: 'owner' },
          agentId,
        } as const,
        GRANT_SECRET,
      ),
      buildId: room.state.pin.buildId,
      protocol: room.state.protocol,
    });
    const early = await agentOptions('agt_gone');
    const agent = await join(harness, room, await agentOptions('agt_gone'));
    await agent.waitForMessage('welcome');
    const other = await join(harness, room, await agentOptions('agt_other'));
    await other.waitForMessage('welcome');
    await connect(harness.testServer, room, 'owner', 'owner');
    const ended = agent.waitForMessage('ended');

    expect((await revoke(harness, 'agt_gone')).status).toBe(204);
    expect(await ended).toEqual({ reason: 'revoked' });
    await waitFor(() => room.clients.length === 2, 'agent disconnected');
    expect(await rejectionCode(join(harness, room, early))).toBe('GRANT_REVOKED');
  });

  it('leaves a removed device’s lone seat open for the account to rejoin', async () => {
    const room = await newRoom(harness.testServer, { ...match, timings: { seatReconnectSec: 5 } });
    const device = await join(harness, room, await deviceOptions(room, 'player', 'dev_lone'));
    await device.waitForMessage('welcome');
    await connect(harness.testServer, room, 'other', 'player');
    await revoke(harness, 'dev_lone');
    await waitFor(() => room.state.seats[0]?.connected === false, 'seat offline');

    expect(room.state.seats[0]?.forfeited).toBe(false);
    const browser = await connect(harness.testServer, room, 'player', 'player');
    await waitFor(() => room.state.seats[0]?.connected === true, 'account back in its seat');
    expect(room.state.seats[0]?.userId).toBe('player');
    expect(browser.roomId).toBe(room.roomId);
  });

  it('drops a device and keeps it out once the owner switches the match room to editing', async () => {
    const room = await newRoom(harness.testServer, match);
    const owner = await connect(harness.testServer, room, 'owner', 'owner');
    const device = await join(harness, room, await deviceOptions(room, 'player', 'dev_switch'));
    await device.waitForMessage('welcome');

    owner.send('phase', { to: 'editing' });
    await waitFor(() => room.clients.length === 1, 'device dropped');

    const again = await deviceOptions(room, 'player', 'dev_switch');
    expect(await rejectionCode(join(harness, room, again))).toBe('GRANT_INVALID');
  });
});
