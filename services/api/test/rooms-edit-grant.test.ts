import { schema } from '@ogm/db';
import { verifyGrant } from '@ogm/room-protocol';
import { expect, it } from 'vitest';

import type { RoomPrincipal } from '../src/rooms/device.js';
import { freshRoomGrant } from '../src/rooms/rooms.js';
import { makeDeps } from './helpers.js';

const now = '2026-11-01T00:00:00.000Z';
const nowMs = Date.parse(now);
const person = (userId: string, capability: 'creator' | 'player'): RoomPrincipal => ({
  kind: 'user',
  userId,
  displayName: userId,
  platformRole: 'none',
  capability,
});
const owner = person('u-owner', 'creator');
const maker = person('u-maker', 'creator');
const member = person('u-member', 'player');

it('grants the changes of a design to who may edit the game now, and not to a player', async () => {
  const deps = makeDeps();
  const game = { id: 'g-1', ownerId: owner.userId, title: 'Castle Game', createdAt: now } as const;
  deps.db
    .insert(schema.games)
    .values({ ...game, visibility: 'private', repoVisibility: 'private' })
    .run();
  deps.db.insert(schema.gameEarlyAccess).values({ gameId: 'g-1', userId: member.userId }).run();
  const email = 'maker@example.com';
  const account = { id: maker.userId, name: 'Maker', email, emailVerified: true };
  deps.db
    .insert(schema.user)
    .values({ ...account, createdAt: new Date(nowMs), updatedAt: new Date(nowMs) })
    .run();
  deps.db
    .insert(schema.rooms)
    .values({
      ...{ id: 'room-1', gameId: 'g-1', branchId: 'main', buildId: 'b-1', ownerId: owner.userId, maxPlayers: 4 },
      ...{ initialPhase: 'editing', createdAt: now },
    })
    .run();
  deps.db
    .insert(schema.roomMembers)
    .values([maker, member].map(({ userId }) => ({ roomId: 'room-1', userId, joinedAt: now })))
    .run();
  const edits = async (user: RoomPrincipal) => {
    const { grant } = await freshRoomGrant(deps, user, 'room-1', nowMs);
    const verified = await verifyGrant(grant, deps.config.roomGrantSecret, nowMs);
    return verified.ok && verified.grant.edits;
  };
  const access = (level: 'play' | 'edit') =>
    deps.db
      .insert(schema.gameAccess)
      .values({ gameId: 'g-1', email, access: level, updatedBy: owner.userId, updatedAt: now })
      .onConflictDoUpdate({ target: [schema.gameAccess.gameId, schema.gameAccess.email], set: { access: level } })
      .run();
  access('play');
  expect(await edits(maker)).toBeUndefined();
  access('edit');
  expect(await edits(maker)).toBe(true);
  expect(await edits(owner)).toBe(true);
  expect(await edits(member)).toBeUndefined();
});
