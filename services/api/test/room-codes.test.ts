import { isFitShortCode, SHORT_CODE_ALPHABET } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { randomInt } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';

import { hashOf } from '../src/invites/tokens.js';
import { createRoomInvitation, joinRoom, recordRoomEnded } from '../src/rooms/rooms.js';
import { asUser, installUsers, makeApp, makeDeps, type TestUser } from './helpers.js';

vi.mock('node:crypto', async (original) => {
  const actual = await original<typeof import('node:crypto')>();
  return { ...actual, randomInt: vi.fn(actual.randomInt) };
});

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
function setup() {
  const deps = makeDeps();
  installUsers(deps, [owner, member]);
  deps.db
    .insert(schema.games)
    .values({
      id: 'g-1',
      ownerId: owner.userId,
      title: 'Castle Game',
      slug: 'castle-game',
      visibility: 'private',
      repoVisibility: 'private',
      createdAt: now,
    })
    .run();
  deps.db.insert(schema.gameEarlyAccess).values({ gameId: 'g-1', userId: member.userId }).run();
  return deps;
}

describe('room codes and links', () => {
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
    const last = await createRoomInvitation(deps, owner, 'room-101', { short: true }, nowMs);
    expect(isFitShortCode(last.code!)).toBe(true);
    expect(last.url).toBe(`${deps.config.appOrigin}/castle-game/join/${last.code}`);
    await expect(createRoomInvitation(deps, owner, 'room-101', { short: true }, nowMs)).resolves.toEqual(last);
  });

  it('leads a link made on a preview to that preview, and any other to the public app', async () => {
    const deps = setup();
    deps.db
      .insert(schema.rooms)
      .values({
        id: 'room-1',
        gameId: 'g-1',
        branchId: 'branch-1',
        buildId: 'build-1',
        ownerId: owner.userId,
        createdAt: now,
      })
      .run();
    const { app } = await makeApp(deps);
    deps.config.previewOrigins = ['https://preview.example.test'];
    for (const [host, origin] of [
      ['preview.example.test', 'https://preview.example.test'],
      ['elsewhere.example.test', new URL(deps.config.appOrigin).origin],
    ] as const) {
      const answer = await app.request('/api/v1/rooms/room-1/invites', {
        method: 'POST',
        headers: { ...asUser(owner.userId), 'content-type': 'application/json', 'x-forwarded-host': host },
        body: JSON.stringify({}),
      });
      expect(answer.status).toBe(201);
      expect(new URL(((await answer.json()) as { url: string }).url).origin).toBe(origin);
    }
  });
});

const room = (id: string) => ({
  id,
  gameId: 'g-1',
  branchId: 'branch-1',
  buildId: 'build-1',
  ownerId: owner.userId,
  createdAt: now,
});

// The link holds the code, so a code that stopped would take a link with it that somebody already sent.
it('keeps the code of every open room, however many its host has shared', async () => {
  const deps = setup();
  const rooms = Array.from({ length: 42 }, (_, index) => room(`room-${index}`));
  deps.db.insert(schema.rooms).values(rooms).run();
  const shares = [];
  for (const { id } of rooms) shares.push(await createRoomInvitation(deps, owner, id, {}, nowMs));
  expect(new Set(shares.map(({ code }) => code)).size).toBe(42);
  for (const [index, { code }] of shares.entries())
    await expect(joinRoom(deps, member, code!, nowMs)).resolves.toMatchObject({ roomId: `room-${index}` });
});

it('lets a player in by the code however it is typed', async () => {
  const deps = setup();
  deps.db.insert(schema.rooms).values(room('room-1')).run();
  await createRoomInvitation(deps, owner, 'room-1', {}, nowMs);
  deps.db.update(schema.invitations).set({ roomCode: '10bc34' }).run();
  for (const typed of ['10bc34', '10BC34', '10b-c34', ' 10b c34', 'lobc34', 'IObc34'])
    await expect(joinRoom(deps, member, typed, nowMs)).resolves.toMatchObject({ roomId: 'room-1' });
});

it('keeps the four digits and the long link of a room that was shared before', async () => {
  const deps = setup();
  deps.db.insert(schema.rooms).values(room('room-1')).run();
  deps.db
    .insert(schema.invitations)
    .values({
      id: 'i-old',
      kind: 'room',
      email: '',
      tokenHash: hashOf('the-long-token-of-it'),
      roomCode: '0123',
      gameId: 'g-1',
      roomId: 'room-1',
      inviterId: owner.userId,
      expiresAt: '2026-11-07T00:00:00.000Z',
      createdAt: now,
    })
    .run();
  for (const reference of ['0123', 'the-long-token-of-it'])
    await expect(joinRoom(deps, member, reference, nowMs)).resolves.toMatchObject({ roomId: 'room-1' });
  await expect(createRoomInvitation(deps, owner, 'room-1', { short: true }, nowMs)).resolves.toMatchObject({
    code: '0123',
    url: `${deps.config.appOrigin}/castle-game/join/0123`,
  });
});

it('opens nothing with the code of a room that ended, was closed to guests or ran out', async () => {
  const deps = setup();
  deps.db.insert(schema.rooms).values(['ended', 'revoked', 'late'].map(room)).run();
  const codes = new Map<string, string>();
  for (const id of ['ended', 'revoked', 'late'])
    codes.set(id, (await createRoomInvitation(deps, owner, id, {}, nowMs)).code!);
  recordRoomEnded(deps, 'ended', { reason: 'owner-closed', endedAt: now });
  deps.db.update(schema.invitations).set({ revokedAt: now }).where(eq(schema.invitations.roomId, 'revoked')).run();
  deps.db.update(schema.invitations).set({ expiresAt: now }).where(eq(schema.invitations.roomId, 'late')).run();
  const refusal = (code: string) => joinRoom(deps, member, code, nowMs).catch((error: unknown) => error);
  for (const code of [codes.get('ended')!, codes.get('revoked')!, codes.get('late')!, '00bb00'])
    expect(await refusal(code)).toMatchObject({ status: 410, code: 'invite_gone' });
});

it('gives no access of its own to a game that the player may not play', async () => {
  const deps = setup();
  deps.db.insert(schema.rooms).values(room('room-1')).run();
  const { code } = await createRoomInvitation(deps, owner, 'room-1', {}, nowMs);
  deps.db.delete(schema.gameEarlyAccess).run();
  await expect(joinRoom(deps, member, code!, nowMs)).rejects.toMatchObject({ status: 403 });
});

it('keeps the long link for an invitation to one address', async () => {
  const deps = setup();
  deps.db.insert(schema.rooms).values(room('room-1')).run();
  const { url, code } = await createRoomInvitation(deps, owner, 'room-1', { email: member.email }, nowMs);
  expect(code).toBeUndefined();
  expect(new URL(url).pathname).toMatch(/^\/join\/[\w-]{22}$/u);
});

it('draws another code when an open room has the first one', async () => {
  const deps = setup();
  deps.db
    .insert(schema.rooms)
    .values([room('room-1'), room('room-2')])
    .run();
  const draw = (code: string) => {
    for (const character of code)
      vi.mocked(randomInt).mockReturnValueOnce(SHORT_CODE_ALPHABET.indexOf(character) as never);
  };
  draw('12bc34');
  expect((await createRoomInvitation(deps, owner, 'room-1', {}, nowMs)).code).toBe('12bc34');
  draw('12bc34');
  draw('56df78');
  expect((await createRoomInvitation(deps, owner, 'room-2', {}, nowMs)).code).toBe('56df78');
});

// The API goes out before the app, and the app that is live then knows only `/join/<token>`.
it('gives an app that asks for no short link the long one, which opens the same room', async () => {
  const deps = setup();
  deps.db.insert(schema.rooms).values(room('room-1')).run();
  const { app } = await makeApp(deps);
  const share = async (query: string) => {
    const answer = await app.request(`/api/v1/rooms/room-1/invites${query}`, {
      method: 'POST',
      headers: { ...asUser(owner.userId), 'content-type': 'application/json' },
      body: '{}',
    });
    return (await answer.json()) as { url: string; code: string };
  };
  const [long, short] = [await share(''), await share('?link=short')];
  expect(short.code).toBe(long.code);
  expect(new URL(short.url).pathname).toBe(`/castle-game/join/${short.code}`);
  expect(new URL(long.url).pathname).toMatch(/^\/join\/[\w-]{22}$/u);
  await expect(joinRoom(deps, member, long.url.split('/').at(-1)!)).resolves.toMatchObject({ roomId: 'room-1' });
});
