import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { buildRefKey, FsCdnTarget } from '@ogm/asset-cdn';
import { schema } from '@ogm/db';
import { afterEach, expect, it, vi } from 'vitest';

import { stopTarget } from '../../src/costs/controls.js';
import { uploadLive } from '../../src/builds/upload-live.js';
import { makeApp } from '../helpers.js';
import { ids, insertBuild, publish, setup } from '../release-fixtures.js';

const never = 'build_01J9ZZZZZZZZZZZZZZZZZZZZZZ';
afterEach(() => void vi.unstubAllEnvs());

/** Released versions one and two, two live, and a build no player ever got. */
async function world() {
  const { deps, source } = setup();
  deps.db.update(schema.games).set({ visibility: 'listed', releaseState: 'released' }).run();
  for (const [index, id] of [ids.build, ids.build2, never].entries()) {
    insertBuild(deps, source, { id, createdAt: `2026-11-0${index + 1}T00:00:00.000Z` });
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
  await publish(app, ids.build);
  await publish(app, ids.build2);
  deps.sqlite.prepare('UPDATE branches SET latest_build_id = ? WHERE id = ?').run(ids.build2, ids.main);
  const store = new FsCdnTarget(mkdtempSync(join(tmpdir(), 'api-cdn-')));
  const lines: string[] = [];
  const upload = async (options = {}) => {
    lines.length = 0;
    const config = { gamesRoot: deps.config.gamesRoot };
    const frameRuntimeSource = 'var OGMFrameRuntime = {};';
    const print = (line: string) => void lines.push(line);
    return uploadLive({ assetCdn: store, frameRuntimeSource, config, log: deps.log }, deps.sqlite, options, print);
  };
  return { deps, store, lines, upload };
}

it('uploads the live version first, then what its maker can go back to, and only what is missing', async () => {
  const { deps, store, lines, upload } = await world();
  await upload({ dryRun: true });
  expect(lines).toEqual([
    `would upload live castle-game ${ids.game}/${ids.build2}`,
    `would upload earlier castle-game ${ids.game}/${ids.build}`,
    '0 versions uploaded, 0 failed; 2 files, 0.00 GB in all',
  ]);
  expect(await store.head(buildRefKey(ids.game, ids.build2))).toBeNull();

  expect(await upload({ liveOnly: true })).toEqual({ uploaded: 1, failed: 0 });
  expect(await store.head(buildRefKey(ids.game, ids.build2))).not.toBeNull();
  expect(await store.head(buildRefKey(ids.game, ids.build))).toBeNull();

  expect(await upload()).toEqual({ uploaded: 2, failed: 0 });
  expect(lines).toEqual([
    `ok live castle-game ${ids.game}/${ids.build2}: 0 files sent, 1 already there`,
    `ok earlier castle-game ${ids.game}/${ids.build}: 1 files sent, 0 already there`,
    '2 versions uploaded, 0 failed; 2 files, 0.00 GB in all',
  ]);
  expect(await store.head(buildRefKey(ids.game, never))).toBeNull();
  // The games root is the only true copy: nothing in it is gone or changed.
  for (const id of [ids.build, ids.build2]) {
    const build = join(deps.config.gamesRoot, ids.game, id);
    expect(readFileSync(join(build, 'index.html'), 'utf8')).toBe(`<h1>${id}</h1>`);
    expect(readdirSync(build)).toEqual(expect.arrayContaining(['.complete', 'assets', 'index.html']));
  }
});

it('goes on with the next version after a failure, and says which one failed', async () => {
  const { deps, lines, upload } = await world();
  writeFileSync(join(deps.config.gamesRoot, ids.game, ids.build2, 'index.html'), 'damaged');
  expect(await upload()).toEqual({ uploaded: 1, failed: 1 });
  expect(lines[0]).toBe(`FAILED live castle-game ${ids.game}/${ids.build2}: cdn_object_file_mismatch`);
  expect(lines[1]).toContain(`ok earlier castle-game ${ids.game}/${ids.build}`);
});

it('leaves out delisted games, test games and versions that failed their check', async () => {
  const { deps, lines, upload } = await world();
  deps.db
    .insert(schema.appMeta)
    .values({ key: `game-release-check:${ids.build}`, value: 'failed' })
    .run();
  await upload({ dryRun: true });
  expect(lines[0]).toBe(`would upload live castle-game ${ids.game}/${ids.build2}`);
  expect(lines).toHaveLength(2);
  deps.sqlite.prepare('UPDATE games SET delisted_at = ?').run('2026-11-05');
  await upload({ dryRun: true });
  expect(lines).toHaveLength(1);
});

it.each([
  ['private', { visibility: 'private' }],
  ['coming soon', { releaseState: 'coming_soon' }],
] as const)('sends nothing of a game that is %s', async (_state, game) => {
  const { deps, store, lines, upload } = await world();
  deps.db.update(schema.games).set(game).run();
  expect(await upload()).toEqual({ uploaded: 0, failed: 0 });
  expect(lines).toEqual(['0 versions uploaded, 0 failed; 0 files, 0.00 GB in all']);
  for await (const object of store.list()) expect.fail(`${object.key} was sent`);
});

it('sends a private game that the list names, and no other one', async () => {
  const { deps, upload } = await world();
  deps.db.update(schema.games).set({ visibility: 'private' }).run();
  vi.stubEnv('OGM_ASSET_CDN_PRIVATE_GAMES', 'g_other');
  expect(await upload()).toEqual({ uploaded: 0, failed: 0 });
  vi.stubEnv('OGM_ASSET_CDN_PRIVATE_GAMES', ids.game);
  expect((await upload()).uploaded).toBeGreaterThan(0);
});

it('passes over a build from before cache plans, which plays from the games host', async () => {
  const { deps, lines, upload } = await world();
  rmSync(join(deps.config.gamesRoot, ids.game, ids.build, 'assets', 'cache-plan.json'));
  expect(await upload()).toEqual({ uploaded: 1, failed: 0 });
  expect(lines[1]).toBe(`skipped earlier castle-game ${ids.game}/${ids.build}: it has no cache plan`);
});

it('sends nothing while an admin has stopped Cloudflare (#3721)', async () => {
  const { deps, store, lines, upload } = await world();
  stopTarget(deps.db, 'cloudflare', { userId: 'u-admin' }, new Date());
  expect(await upload()).toEqual({ uploaded: 0, failed: 1 });
  expect(lines).toEqual([expect.stringContaining('paused by an admin')]);
  expect(await store.head(buildRefKey(ids.game, ids.build2))).toBeNull();
});
