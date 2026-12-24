import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { buildRefKey, FsCdnTarget, type FrameList } from '@ogm/asset-cdn';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

import { asUser, INTERNAL_TOKEN, makeApp } from './helpers.js';
import { ids, insertBuild, publish, setup } from './release-fixtures.js';

/** Two released versions from before the CDN: the second is live, and neither was ever uploaded. */
async function world() {
  const { deps, source } = setup();
  deps.db.update(schema.games).set({ visibility: 'listed' }).run();
  for (const id of [ids.build, ids.build2]) {
    insertBuild(deps, source, { id });
    const page = `<h1>${id}</h1>`;
    const build = join(deps.config.gamesRoot, ids.game, id);
    const sha256 = createHash('sha256').update(page).digest('hex');
    mkdirSync(join(build, 'assets'));
    writeFileSync(join(build, 'index.html'), page);
    writeFileSync(
      join(build, 'assets', 'cache-plan.json'),
      JSON.stringify({ entries: [{ sha256, url: 'index.html', sourcePath: 'index.html', bytes: page.length }] }),
    );
  }
  const { app } = await makeApp(deps);
  const [first, second] = [await publish(app, ids.build), await publish(app, ids.build2)];
  const released = [await first.json(), await second.json()] as [{ id: string }, { id: string }];
  const directory = mkdtempSync(join(tmpdir(), 'api-cdn-'));
  const store = new FsCdnTarget(directory);
  deps.assetCdn = store;
  deps.frameRuntimeSource = 'var OGMFrameRuntime = {};';
  const live = () =>
    deps.db
      .select({ buildId: schema.releases.buildId })
      .from(schema.games)
      .innerJoin(schema.releases, eq(schema.releases.id, schema.games.publishedReleaseId))
      .get()?.buildId;
  expect(live()).toBe(ids.build2);
  return { deps, app, released, store, directory, live };
}
type World = Awaited<ReturnType<typeof world>>;

const waysBack: Record<string, (world: World) => Response | Promise<Response>> = {
  'a maker restores it': ({ app, released }) =>
    app.request(`/api/v1/games/${ids.game}/rollback`, {
      method: 'POST',
      headers: { ...asUser(ids.user), 'content-type': 'application/json' },
      body: JSON.stringify({ releaseId: released[0].id }),
    }),
  'a maker publishes the older build': ({ app }) => publish(app, ids.build),
  'the newer one fails its check': ({ deps, app, released }) => {
    deps.config.artifactReleaseGate = true;
    deps.config.gameReleaseCheck = true;
    return app.request(`/internal/operator/games/castle-game/builds/${ids.build2}/release-check`, {
      method: 'POST',
      headers: { 'x-ogm-internal': INTERNAL_TOKEN, 'content-type': 'application/json' },
      body: JSON.stringify({ result: 'failed', releaseId: released[1].id }),
    });
  },
};

// The games Worker answers 404 for a version nobody uploaded (#3324).
it.each(Object.entries(waysBack))('uploads an older version before it goes live because %s', async (_why, goBack) => {
  const played = await world();
  expect((await goBack(played)).status).toBeLessThan(300);
  expect(played.live()).toBe(ids.build);
  const stored = (key: string) => readFileSync(join(played.directory, key), 'utf8');
  const { files } = JSON.parse(stored(buildRefKey(ids.game, ids.build))) as { files: string };
  const list = JSON.parse(stored(files)) as FrameList;
  expect(stored(list.files['index.html?frameObserver=2']!.key)).toContain(`<h1>${ids.build}</h1>`);
});

// A store that is down must not keep a bad version live: the older one plays from the games host.
it.each(Object.entries(waysBack))('goes live from this host when the store fails and %s', async (_why, goBack) => {
  const played = await world();
  played.store.put = () => Promise.reject(new Error('provider down'));
  expect((await goBack(played)).status).toBeLessThan(300);
  expect(played.live()).toBe(ids.build);
  expect(await played.store.head(buildRefKey(ids.game, ids.build))).toBeNull();
});

it.each(Object.entries(waysBack))(
  'keeps the live version when the older one is damaged and %s',
  async (_why, goBack) => {
    const played = await world();
    writeFileSync(join(played.deps.config.gamesRoot, ids.game, ids.build, 'index.html'), 'damaged');
    const response = await goBack(played);
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ error: 'cdn_object_file_mismatch' });
    expect(played.live()).toBe(ids.build2);
  },
);

// A maker can step back in a private game too, and none of its files may leave this host.
it.each(Object.entries(waysBack))('sends nothing of a private game when %s', async (_why, goBack) => {
  const played = await world();
  played.deps.db.update(schema.games).set({ visibility: 'private' }).run();
  const asked: string[] = [];
  played.store.put = (key) => Promise.reject(new Error(`put ${asked.push(key)}`));
  played.store.head = (key) => Promise.reject(new Error(`head ${asked.push(key)}`));
  expect((await goBack(played)).status).toBeLessThan(300);
  expect(played.live()).toBe(ids.build);
  expect(asked).toEqual([]);
});

it('still goes back to a build from before cache plans, which plays from the games host', async () => {
  const played = await world();
  rmSync(join(played.deps.config.gamesRoot, ids.game, ids.build, 'assets', 'cache-plan.json'));
  expect((await waysBack['a maker restores it']!(played)).status).toBe(201);
  expect(played.live()).toBe(ids.build);
  expect(await played.store.head(buildRefKey(ids.game, ids.build))).toBeNull();
});
