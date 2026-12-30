import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { buildRefKey, frameObjects, FsCdnTarget, type BuildRef, type FrameList } from '@ogm/asset-cdn';
import { schema } from '@ogm/db';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { stopTarget } from '../../src/costs/controls.js';
import { FsBaseDocSource } from '../../src/design/base-doc.js';
import { releaseRuntimeFor } from '../../src/releases/routes.js';
import { builtFiles, completeRun, ids, SECRET, SHA, TICKET, world } from './fixtures.js';

const archiveOf = (dir: string) => execFileSync('tar', ['--format=ustar', '-czf', '-', '-C', dir, '.']);

async function upload(app: ReturnType<typeof world>['app'], body: Buffer) {
  const check = await app.request(`http://127.0.0.1:4000/internal/jobs/by-ticket/${TICKET}/publish-checks`, {
    method: 'POST',
    headers: { authorization: `Bearer ${SECRET}`, 'x-gm-sha': SHA, 'content-type': 'application/json' },
    body: JSON.stringify({
      gitSha: SHA,
      artifactSha256: createHash('sha256').update(body).digest('hex'),
      surface: 'game',
      sizes: [],
      checks: [
        { name: 'pnpm run build', result: 'passed' },
        { name: 'pnpm run test', result: 'passed' },
      ],
    }),
  });
  const { id } = (await check.json()) as { id: string };
  return app.request(`http://127.0.0.1:4000/internal/jobs/by-ticket/${TICKET}/build`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${SECRET}`,
      'x-gm-sha': SHA,
      'x-gm-check-id': id,
      'content-type': 'application/gzip',
    },
    body,
  });
}

/** A listed game's build goes live by itself, which reads the design that came with it. */
function setGame(deps: ReturnType<typeof world>['deps'], game: Partial<typeof schema.games.$inferInsert>) {
  releaseRuntimeFor(deps).source = new FsBaseDocSource(deps.config.gamesRoot);
  deps.db.update(schema.games).set(game).run();
}

/** Only a public game's files are sent, and the fixture game is private. */
const makePublic = (deps: ReturnType<typeof world>['deps']) =>
  setGame(deps, { visibility: 'listed', releaseState: 'released' });

const latestBuildId = (deps: ReturnType<typeof world>['deps']) =>
  deps.sqlite
    .prepare<[string], { latest_build_id: string | null }>('SELECT latest_build_id FROM branches WHERE id = ?')
    .get(ids.main)?.latest_build_id;

describe('publishing to the asset CDN', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('uploads every object the cache plan references and verifies it before the branch points at the build', async () => {
    const { deps, app } = world();
    const store = new FsCdnTarget(mkdtempSync(join(tmpdir(), 'api-cdn-')));
    deps.assetCdn = store;
    deps.frameRuntimeSource = 'var OGMFrameRuntime = {};';
    makePublic(deps);
    completeRun(deps);

    const response = await upload(app, archiveOf(builtFiles()));
    expect(response.status).toBe(201);
    const { buildId } = (await response.json()) as { buildId: string };
    expect(latestBuildId(deps)).toBe(buildId);

    const plan = JSON.parse(
      readFileSync(join(deps.config.gamesRoot, ids.game, buildId, 'assets', 'cache-plan.json'), 'utf8'),
    ) as { entries: { sha256: string; bytes: number }[] };
    expect(plan.entries.length).toBeGreaterThan(0);
    const manifest = readFileSync(join(deps.config.gamesRoot, ids.game, buildId, '.ogm-cdn-manifest'), 'utf8').trim();
    expect(await store.head(manifest)).toMatchObject({ sha256: manifest.slice(0, 64) });
    for (const entry of plan.entries) {
      const stored = [];
      for await (const object of store.list()) if (object.key.startsWith(entry.sha256)) stored.push(object);
      expect(stored).toEqual([{ key: expect.stringMatching(/^[0-9a-f]{64}\.[a-z0-9]+$/u), bytes: entry.bytes }]);
    }
  });

  it('publishes from this host when the store fails, and names the build whose upload has to be repeated', async () => {
    const { deps, app } = world();
    const dir = mkdtempSync(join(tmpdir(), 'api-cdn-'));
    const store = new FsCdnTarget(dir);
    const attention = join(dir, 'attention.md');
    vi.stubEnv('OGM_ASSET_CDN_ATTENTION', attention);
    const logged: unknown[] = [];
    deps.log = (entry) => void logged.push(entry);
    deps.assetCdn = store;
    deps.frameRuntimeSource = 'var OGMFrameRuntime = {};';
    makePublic(deps);
    completeRun(deps);
    // The build's own files arrive; the frame's files after them don't.
    const { runtime } = frameObjects(deps.frameRuntimeSource);
    const put = store.put.bind(store);
    store.put = (key, bytes) => (key === runtime.key ? Promise.reject(new Error('provider down')) : put(key, bytes));

    const response = await upload(app, archiveOf(builtFiles()));
    expect(response.status).toBe(201);
    const { buildId } = (await response.json()) as { buildId: string };
    expect(latestBuildId(deps)).toBe(buildId);
    expect(logged).toContainEqual({
      event: 'cdn_upload_incomplete',
      gameId: ids.game,
      buildId,
      reason: 'cdn_upload_failed',
    });
    expect(readFileSync(attention, 'utf8')).toMatch(
      new RegExp(`HS_ATTENTION asset-cdn: ${buildId} .*repeat its upload\\n$`, 'u'),
    );
    // Half an upload never counts as there: the games Worker finds a build only by its ref.
    expect(await store.head(buildRefKey(ids.game, buildId))).toBeNull();
    expect(readdirSync(join(deps.config.gamesRoot, ids.game, buildId))).not.toContain('.ogm-cdn-frame');
  });

  it('logs what a player who has the live version downloads for the new one (#4105)', async () => {
    const { deps, app } = world();
    deps.assetCdn = new FsCdnTarget(mkdtempSync(join(tmpdir(), 'api-cdn-')));
    deps.frameRuntimeSource = 'var OGMFrameRuntime = {};';
    const logged: { event?: unknown }[] = [];
    deps.log = (entry) => void logged.push(entry);
    makePublic(deps);
    completeRun(deps);
    const { buildId: from } = (await (await upload(app, archiveOf(builtFiles()))).json()) as { buildId: string };
    deps.sqlite.prepare("UPDATE jobs SET state = 'running' WHERE id = ?").run(ids.job);
    const { buildId } = (await (await upload(app, archiveOf(builtFiles()))).json()) as { buildId: string };
    // The same files again: only the version's own list of them can differ.
    const report = logged.find(({ event }) => event === 'game_update_size');
    expect(report).toMatchObject({ gameId: ids.game, from, buildId, again: [] });
    expect((report as { newFiles?: number }).newFiles).toBeLessThanOrEqual(1);
  });

  it('refuses to publish without the CDN when the R2 setup is incomplete, keeping the old version live', async () => {
    const { deps, app } = world();
    vi.stubEnv('OGM_ASSET_CDN_DIR', '');
    vi.stubEnv('OGM_ASSET_CDN_R2_BUCKET', '');
    makePublic(deps);
    completeRun(deps);
    const first = await upload(app, archiveOf(builtFiles()));
    expect(first.status).toBe(201);
    const { buildId: before } = (await first.json()) as { buildId: string };
    deps.sqlite.prepare("UPDATE jobs SET state = 'running' WHERE id = ?").run(ids.job);
    // Only the bucket is set: publishing would silently skip the CDN that promotion later requires.
    vi.stubEnv('OGM_ASSET_CDN_R2_BUCKET', 'ogm-assets');

    const response = await upload(app, archiveOf(builtFiles()));
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ state: 'failed', reason: 'cdn_config_invalid' });
    expect(latestBuildId(deps)).toBe(before);
  });
});

// A private game's files must not leave this host, whatever the store holds or does.
describe('publishing a game that not everybody may play', () => {
  it.each([
    ['private', { visibility: 'private', releaseState: 'released' }],
    ['coming soon', { visibility: 'listed', releaseState: 'coming_soon' }],
    ['a test game', { visibility: 'listed', releaseState: 'released', test: true }],
    ['delisted', { visibility: 'listed', releaseState: 'released', delistedAt: '2026-12-22T00:00:00.000Z' }],
  ] as const)('sends nothing while it is %s', async (_state, game) => {
    const { deps, app } = world();
    const asked: string[] = [];
    const refuse = (what: string) => (key: string) => {
      asked.push(`${what} ${key}`);
      return Promise.reject(new Error('must not be asked'));
    };
    const store = new FsCdnTarget(mkdtempSync(join(tmpdir(), 'api-cdn-')));
    store.put = refuse('put');
    store.head = refuse('head');
    deps.assetCdn = store;
    deps.frameRuntimeSource = 'var OGMFrameRuntime = {};';
    setGame(deps, game);
    completeRun(deps);

    const response = await upload(app, archiveOf(builtFiles()));
    expect(response.status).toBe(201);
    const { buildId } = (await response.json()) as { buildId: string };
    expect(latestBuildId(deps)).toBe(buildId);
    expect(asked).toEqual([]);
  });
});

// Its invited players get such a game from the CDN, behind the same pass. The list never opens it for another game.
describe('publishing a private game that may use the CDN', () => {
  afterEach(() => vi.unstubAllEnvs());
  it.each([
    [
      'sends it while the list names it',
      `g_other, ${ids.game}`,
      { visibility: 'private', releaseState: 'released' },
      true,
    ],
    [
      'sends nothing for the name of another game',
      'g_other',
      { visibility: 'private', releaseState: 'released' },
      false,
    ],
    ['sends nothing before its release', ids.game, { visibility: 'private', releaseState: 'coming_soon' }, false],
    ['sends nothing of a test game', ids.game, { visibility: 'private', releaseState: 'released', test: true }, false],
  ] as const)('%s', async (_what, list, game, sent) => {
    vi.stubEnv('OGM_ASSET_CDN_PRIVATE_GAMES', list);
    const { deps, app } = world();
    const store = new FsCdnTarget(mkdtempSync(join(tmpdir(), 'api-cdn-')));
    deps.assetCdn = store;
    deps.frameRuntimeSource = 'var OGMFrameRuntime = {};';
    setGame(deps, game);
    completeRun(deps);
    expect((await upload(app, archiveOf(builtFiles()))).status).toBe(201);
    const keys: string[] = [];
    for await (const { key } of store.list()) keys.push(key);
    expect(keys.length > 0).toBe(sent);
  });
});

describe('publishing the CDN game frame', () => {
  it('uploads the frame runtime, entry and build ref the games Worker serves the build with (#3324)', async () => {
    const { deps, app } = world();
    const dir = mkdtempSync(join(tmpdir(), 'api-cdn-'));
    const store = new FsCdnTarget(dir);
    deps.assetCdn = store;
    deps.frameRuntimeSource = 'var OGMFrameRuntime = {};';
    makePublic(deps);
    completeRun(deps);

    const response = await upload(app, archiveOf(builtFiles()));
    expect(response.status).toBe(201);
    const { buildId } = (await response.json()) as { buildId: string };
    const root = join(deps.config.gamesRoot, ids.game, buildId);
    const { runtime, entry } = frameObjects('var OGMFrameRuntime = {};');
    const refKey = buildRefKey(ids.game, buildId);
    const stored = new Map<string, number>();
    for await (const object of store.list()) stored.set(object.key, object.bytes);
    expect(stored.get(entry.key)).toBe(entry.bytes.length);
    expect(stored.get(runtime.key)).toBe(runtime.bytes.length);
    const ref = JSON.parse(readFileSync(join(dir, refKey), 'utf8')) as BuildRef;
    expect(ref).toEqual({
      version: 1,
      gameId: ids.game,
      buildId,
      manifest: readFileSync(join(root, '.ogm-cdn-manifest'), 'utf8').trim(),
      files: expect.any(String),
      entry: entry.key,
    });
    // The frame's first page is the one the games host serves, with the host's scripts in it, and all of them are there.
    const { files } = JSON.parse(readFileSync(join(dir, ref.files), 'utf8')) as FrameList;
    const page = readFileSync(join(dir, files['index.html?frameObserver=2']!.key), 'utf8');
    const scripts = [...page.matchAll(/src="\.\/([^"]+)"/gu)].map(([, path]) => path!);
    expect(scripts).toHaveLength(4);
    for (const path of [...scripts, 'assets/cache-plan.json']) expect(stored.get(files[path]!.key)).toBeGreaterThan(0);
    // GC keeps every object of the build.
    const kept = readFileSync(join(root, '.ogm-cdn-frame'), 'utf8').trim().split('\n');
    expect(kept).toEqual(
      expect.arrayContaining([
        refKey,
        ref.files,
        entry.key,
        runtime.key,
        ...scripts.slice(0, 3).map((path) => files[path]!.key),
      ]),
    );
  });

  it('refuses the publish when the frame runtime is missing, keeping the old version live', async () => {
    const { deps, app } = world();
    deps.assetCdn = new FsCdnTarget(mkdtempSync(join(tmpdir(), 'api-cdn-')));
    deps.frameRuntimeSource = '';
    makePublic(deps);
    completeRun(deps);
    const response = await upload(app, archiveOf(builtFiles()));
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ state: 'failed', reason: 'cdn_frame_runtime_missing' });
    expect(latestBuildId(deps)).toBeFalsy();
  });
});

it('publishes from this host while an admin has stopped Cloudflare, so the game goes on (#3721)', async () => {
  const { deps, app } = world();
  const dir = mkdtempSync(join(tmpdir(), 'api-cdn-'));
  vi.stubEnv('OGM_ASSET_CDN_ATTENTION', join(dir, 'attention.md'));
  const store = new FsCdnTarget(dir);
  const put = vi.spyOn(store, 'put');
  deps.assetCdn = store;
  deps.frameRuntimeSource = 'var OGMFrameRuntime = {};';
  makePublic(deps);
  completeRun(deps);
  stopTarget(deps.db, 'cloudflare', { userId: 'u-admin' }, new Date());
  const response = await upload(app, archiveOf(builtFiles()));
  expect(response.status).toBe(201);
  expect(latestBuildId(deps)).toBe(((await response.json()) as { buildId: string }).buildId);
  expect(put).not.toHaveBeenCalled();
});
