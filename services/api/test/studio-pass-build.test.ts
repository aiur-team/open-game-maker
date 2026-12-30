import { schema } from '@ogm/db';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { classifiedBuild } from './release-fixtures.js';
import { bothSides, MAKER, MAKERS_GAME, PLAYER } from './studio-pass.fixture.js';

let sides: Awaited<ReturnType<typeof bothSides>>;
beforeEach(async () => {
  sides = await bothSides();
});
afterEach(() => sides.stop());

it('gets the maker a play token for a version that players do not have yet, and a player none (#4795)', async () => {
  const { prod, studio, ids, ask, seen } = sides;
  const version = (where: typeof prod, id: string) => {
    const [branchId, createdAt] = [`br_${MAKERS_GAME}`, '2026-12-01T00:00:00.000Z'];
    where.deps.db
      .insert(schema.branches)
      .values({
        id: branchId,
        gameId: MAKERS_GAME,
        name: 'main',
        gitRef: 'main',
        createdBy: ids[MAKER]!,
        status: 'active',
        createdAt,
      })
      .onConflictDoNothing()
      .run();
    const build = { id, gameId: MAKERS_GAME, branchId, ...classifiedBuild('a'.repeat(40)), sdkVersion: '1.0.0' };
    const state = { status: 'tested', artifact: 'present', artifactPath: `/builds/${id}` } as const;
    const hash = 'b'.repeat(64);
    where.deps.db
      .insert(schema.builds)
      .values({ ...build, ...state, saveSchemaVersion: 1, achievementCatalogHash: hash, createdAt })
      .run();
  };
  for (const side of [prod, studio]) {
    side.deps.config.playTokenSecret = 'play-token-secret-of-at-least-32-bytes';
    version(side, 'build_released');
    side.deps.db.update(schema.games).set({ visibility: 'listed' }).run();
  }
  version(studio, 'build_newer');
  const token = (email: string, buildId: string) =>
    ask(email, `/api/v1/games/${MAKERS_GAME}/play-token`, { json: { buildId } });
  // A version that production has never waits for the studio.
  expect((await token(MAKER, 'build_released')).status).toBe(200);
  expect(seen).toHaveLength(0);
  const newer = await token(MAKER, 'build_newer');
  expect([newer.status, await newer.json()]).toEqual([200, expect.objectContaining({ token: expect.any(String) })]);
  expect(seen).toHaveLength(1);
  // A player's request ends here. Another maker's is the studio's to refuse.
  expect((await token(PLAYER, 'build_newer')).status).toBe(404);
  expect(seen).toHaveLength(1);
  sides.role(prod, PLAYER, 'maker');
  sides.role(studio, PLAYER, 'maker');
  expect((await token(PLAYER, 'build_newer')).status).toBe(404);
  expect(seen).toHaveLength(2);
});
