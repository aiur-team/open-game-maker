import { schema } from '@ogm/db';
import { expect, it } from 'vitest';
import { gameAccesses, playGrants } from '../../src/games/access-batch.js';
import { createGameRow, getGameAccess, hasGameGrant } from '../../src/games/games.js';
import { ids, now, setup } from '../release-fixtures.js';

it('batches the same access decisions as individual reads and observes later changes', () => {
  const { deps } = setup();
  deps.db
    .insert(schema.user)
    .values({
      id: ids.user,
      name: 'Owner',
      email: 'owner@example.test',
      emailVerified: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    })
    .run();
  const other = createGameRow(deps.db, {
    ownerId: ids.user,
    title: 'Second',
    repoVisibility: 'private',
  });
  deps.db
    .insert(schema.gameAccess)
    .values([
      { gameId: ids.game, email: 'owner@example.test', access: 'hide', updatedBy: ids.user, updatedAt: now },
      { gameId: other.id, email: 'owner@example.test', access: 'edit', updatedBy: ids.user, updatedAt: now },
    ])
    .run();
  deps.db.insert(schema.gameEarlyAccess).values({ gameId: other.id, userId: ids.user }).run();
  const access = gameAccesses(deps.db, ids.user);
  for (const gameId of [ids.game, other.id]) {
    expect(access.get(gameId)).toBe(getGameAccess(deps.db, gameId, ids.user));
    expect(playGrants(deps.db, ids.user).has(gameId)).toBe(hasGameGrant(deps.db, gameId, ids.user));
  }
  expect(playGrants(deps.db, ids.user)).toEqual(new Set([other.id]));
});
