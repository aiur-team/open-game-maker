import { mkdirSync, writeFileSync } from 'node:fs';
import { join as path } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { createApp } from '../src/app/app.js';
import { scanRoutes } from '../src/app/routes-scan.js';
import { keepReplacedDesign } from '../src/published-design/kept.js';
import { storePublishedDesigns } from '../src/published-design/store.js';
import { recordRoomEnded } from '../src/rooms/rooms.js';
import { asUser } from './helpers.js';
import { friend, host, stranger, world } from './room-build-fixture.js';
import { designDoc, fixtureManifest, ids, publish } from './release-fixtures.js';

/* #4303: a page that loads a room's build again (a reload, an invite, a return to the app) needs its design too. */

afterEach(() => vi.restoreAllMocks());
const HOUR = 3_600_000;

/** The room on the first release, a friend in it, the second release live, and prod's copy of the designs. */
async function released() {
  const made = await world();
  const { deps, source, app, clock, openRoom, join } = made;
  // The studio's routes read each build's design from its files.
  const files = path(deps.config.gamesRoot, ids.game, ids.build);
  mkdirSync(path(files, 'design'), { recursive: true });
  writeFileSync(path(files, 'design', 'design.json'), JSON.stringify(designDoc()));
  writeFileSync(path(files, 'manifest.json'), JSON.stringify(fixtureManifest()));
  const prodDeps = { ...deps, config: { ...deps.config, gamesRoot: '/nonexistent' } };
  const prod = createApp(prodDeps);
  await scanRoutes(prod, { deps: prodDeps, role: 'prod' });
  await storePublishedDesigns(deps, source);
  const first = deps.sqlite.prepare('SELECT id FROM releases WHERE build_id = ?').get(ids.build) as { id: string };
  expect((await join(friend, await openRoom())).status).toBe(200);
  // Past the two hours in which any player still gets a replaced build (#2090): only the room holds it now.
  clock.ago = 3 * HOUR;
  expect((await publish(app, ids.build2)).status).toBe(201);
  clock.ago = 0;
  await storePublishedDesigns(deps, source);
  const design = async (on: typeof app, who: { userId: string }, release?: string) => {
    const query = release ? `?release=${release}` : '';
    const answer = await on.request(`/api/v1/games/${ids.game}/builds/${ids.build}/design${query}`, {
      headers: asUser(who.userId),
    });
    return answer.ok ? ((await answer.json()) as { buildId: string; doc: unknown }) : answer.status;
  };
  return { ...made, prod, first: first.id, design };
}

describe('the design of a build an open room holds (#4303)', () => {
  it('loads again for the seated players, in the studio and in prod, and for nobody else', async () => {
    const { app, prod, first, design } = await released();
    for (const on of [app, prod])
      for (const who of [host, friend])
        for (const release of [undefined, first])
          expect(await design(on, who, release)).toMatchObject({ buildId: ids.build, doc: designDoc() });
    for (const on of [app, prod]) expect(await design(on, stranger)).toBeTypeOf('number');
    // No permit comes with it: a permit would let the player publish the replaced design for everybody, past the room.
    expect(await design(app, friend)).not.toHaveProperty('snapshotPermit');
  });

  it("serves only the build's own last release, never another one by name", async () => {
    const { deps, app, prod, design } = await released();
    const other = deps.sqlite.prepare('SELECT id FROM releases WHERE build_id = ?').get(ids.build2) as { id: string };
    for (const on of [app, prod]) expect(await design(on, friend, other.id)).toBeTypeOf('number');
    // A newer design of the same build that goes live replaces the kept one instead of keeping both.
    keepReplacedDesign(deps.db, ids.game, { releaseId: 'next-release', buildId: ids.build }, new Date());
    expect(deps.sqlite.prepare('SELECT build_id FROM replaced_published_designs').all()).toEqual([
      { build_id: ids.build2 },
    ]);
  });

  it("sends nobody on to another game's room", async () => {
    const { join, openRoom } = await world();
    const invite = await openRoom();
    const pin = (gameId: string, buildId: string) =>
      `${invite}?gameId=${gameId}&branchId=${ids.main}&buildId=${buildId}`;
    expect(await (await join(friend, pin('g_other', ids.build))).json()).toEqual({ error: 'room_game_mismatch' });
    expect(await (await join(friend, pin(ids.game, ids.build2))).json()).toEqual({ error: 'room_pin_mismatch' });
  });

  it('is gone once the room ends, as the build is', async () => {
    const { deps, app, prod, design } = await released();
    recordRoomEnded(deps, 'room-1', { reason: 'finished', endedAt: new Date().toISOString() });
    for (const on of [app, prod]) for (const who of [host, friend]) expect(await design(on, who)).toBeTypeOf('number');
  });

  it('is kept in prod for the hold only, and then deleted', async () => {
    for (const end of ['a request', 'a release'] as const) {
      const { deps, prod, design } = await released();
      const kept = () => deps.sqlite.prepare('SELECT release_id FROM replaced_published_designs').all();
      expect(kept()).toHaveLength(1);
      deps.sqlite
        .prepare('UPDATE replaced_published_designs SET replaced_at = ?')
        .run(new Date(Date.now() - 25 * HOUR).toISOString());
      // The room still holds the build (it was replaced just now), but its kept design is past the hold.
      if (end === 'a request') expect(await design(prod, friend)).toBeTypeOf('number');
      const live = deps.sqlite.prepare('SELECT published_release_id AS id FROM games').get() as { id: string };
      if (end === 'a release')
        keepReplacedDesign(deps.db, ids.game, { releaseId: live.id, buildId: ids.build2 }, new Date());
      expect(kept()).toEqual([]);
      vi.restoreAllMocks();
    }
  });
});
