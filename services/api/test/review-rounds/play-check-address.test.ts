import { beforeEach, expect, it, vi } from 'vitest';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { derivedShortCode } from '../../src/short-codes/codes.js';
import roundRoutes from '../../src/review-rounds/routes.js';
import { ids, world } from '../builds/fixtures.js';
import { asUser } from '../helpers.js';

/* The app runs at a public address and, for the same data, at a private preview address (#3724). */
const publicApp = 'https://app.example.test';
const preview = 'https://preview.example.test:8444';
const gate = vi.fn();
let check: (link: string) => Promise<Response>;
let db: ReturnType<typeof world>['deps']['db'];

beforeEach(() => {
  const { deps, app } = world();
  db = deps.db;
  deps.config.previewOrigins = [preview];
  deps.reviewPlayGate = gate.mockReset().mockReturnValue({ state: 'pass' });
  app.route('/api/v1', roundRoutes);
  check = async (link) =>
    app.request(`http://example.test/api/v1/games/${ids.game}/review-play-check?url=${encodeURIComponent(link)}`, {
      headers: asUser(ids.user),
    });
});

it.each([
  `/g/${ids.game}/review-play-test?preview=77&build=preview-1`,
  `/g/${ids.game}/play?build=b1&scenario=yard`,
  `/g/${ids.game}?mode=edit&build=b1`,
])('gives %s one verdict, whichever of the two addresses the link names', async (path) => {
  for (const origin of [publicApp, preview]) {
    const response = await check(`${origin}${path}`);
    expect(await response.json()).toEqual({ state: 'pass', url: `${publicApp}${path}` });
    expect(gate).toHaveBeenLastCalledWith(`${publicApp}${path}`, ids.user);
  }
});

it.each([
  `https://elsewhere.example/g/${ids.game}/play?build=b1`,
  `https://preview.example.test/g/${ids.game}/play?build=b1`,
  `https://someone@preview.example.test:8444/g/${ids.game}/play?build=b1`,
  `${preview}/g/${ids.game}/play?build=b1#frame`,
  `${preview}//elsewhere.example/g/${ids.game}/play?build=b1`,
  `${preview}/g/another-game/play?build=b1`,
  'about:<',
])('still refuses %s and starts no check', async (link) => {
  const response = await check(link);
  expect(response.status).toBe(400);
  expect(gate).not.toHaveBeenCalled();
});

it('checks a build by its short link as by its long one', async () => {
  db.update(schema.games).set({ slug: 'castle-game' }).where(eq(schema.games.id, ids.game)).run();
  const { id: branchId } = db.select().from(schema.branches).where(eq(schema.branches.gameId, ids.game)).get()!;
  db.insert(schema.builds)
    .values({
      id: 'build_one',
      gameId: ids.game,
      branchId,
      gitSha: 'a'.repeat(40),
      sdkVersion: '1.0.0',
      saveSchemaVersion: 1,
      achievementCatalogHash: 'b'.repeat(64),
      status: 'tested',
      artifact: 'present',
      artifactPath: '/nowhere',
      createdAt: '2026-11-01T00:00:00.000Z',
    })
    .run();
  const short = `${publicApp}/castle-game/build/${derivedShortCode('build_one')}`;
  const long = `${publicApp}/g/${ids.game}?build=build_one&scenario=yard`;
  expect(await (await check(`${short}?scenario=yard`)).json()).toEqual({ state: 'pass', url: long });
  expect(gate).toHaveBeenLastCalledWith(long, ids.user);
  // A game's old name still leads to it.
  db.insert(schema.gameSlugs).values({ slug: 'old-castle', gameId: ids.game, createdAt: '2026-11-01' }).run();
  expect((await check(`${short.replace('castle-game', 'old-castle')}/`)).status).toBe(200);
  for (const link of [`${publicApp}/castle-game/build/00bb00`, short.replace('castle-game', 'other-game')])
    expect((await check(link)).status).toBe(400);
});
