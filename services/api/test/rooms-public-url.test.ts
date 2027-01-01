import { schema } from '@ogm/db';
import { expect, it } from 'vitest';

import { grantResponse } from '../src/rooms/grant.js';
import { makeDeps, type TestUser } from './helpers.js';

const player: TestUser = {
  kind: 'user',
  userId: 'u-player',
  email: 'player@example.com',
  displayName: 'Player',
  platformRole: 'none',
  capability: 'player',
};
const room = {
  id: 'room-1',
  gameId: 'g-1',
  branchId: 'main',
  buildId: 'build-1',
  endedAt: null,
  initialPhase: 'playing',
} as typeof schema.rooms.$inferSelect;

it('sends clients to the Funnel /ws/rooms route until OGM_ROOMS_PUBLIC_URL names the hosted rooms service', async () => {
  const deps = makeDeps();
  const createdAt = '2026-12-20T00:00:00.000Z';
  const nowMs = Date.parse(createdAt);
  deps.db
    .insert(schema.games)
    .values({
      ...{ id: room.gameId, ownerId: 'u-owner', title: 'Castle', createdAt },
      ...{ visibility: 'private', repoVisibility: 'private' },
    })
    .run();
  expect((await grantResponse(deps, room, player, 'player', nowMs)).roomsUrl).toBe(
    'https://api.example.test:8443/ws/rooms',
  );

  deps.config.roomsPublicUrl = 'https://rooms.example.test/';
  expect((await grantResponse(deps, room, player, 'player', nowMs)).roomsUrl).toBe('https://rooms.example.test');
});
