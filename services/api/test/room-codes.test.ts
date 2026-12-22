import { schema } from '@ogm/db';
import { describe, expect, it } from 'vitest';

import { createRoomInvitation, joinRoom } from '../src/rooms/rooms.js';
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
function setup() {
  const deps = makeDeps();
  installUsers(deps, [owner, member]);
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

  it('leads a link made on a preview to that preview, and any other to the public app', async () => {
    const deps = setup();
    deps.config.previewOrigins = ['https://preview.example.test'];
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
