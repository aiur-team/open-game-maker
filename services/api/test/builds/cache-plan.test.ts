import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { cachePlanSchema, gameToHostSchema, type CachePlan, type CachePlanEntry } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { completeBuildCache, storeDisplayImageBlobs } from '../../src/builds/cache-plan.js';
import { stageArtifact, publishStaged } from '../../src/builds/publish.js';
import { collectBuildArtifact } from '../../src/releases/gc.js';
import { ensureMainBranch } from '../../src/design/store.js';
import { builtFiles, completeRun, ids, SHA, world } from './fixtures.js';

const archiveOf = (dir: string) => execFileSync('tar', ['--format=ustar', '-czf', '-', '-C', dir, '.']);
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

function emptyTotals(): CachePlan['totals'] {
  const phases = () => ({
    boot: { bytes: 0, files: 0 },
    ready: { bytes: 0, files: 0 },
    stream: { bytes: 0, files: 0 },
  });
  return { desktop: phases(), mobile: phases(), low: phases() };
}

function cachedBuild(blobs: { bytes: Buffer; ext: 'mp3' | 'png'; kind: 'music' | 'sprite' }[]): string {
  const dir = builtFiles();
  mkdirSync(join(dir, 'a'), { recursive: true });
  const entries: CachePlanEntry[] = blobs.map(({ bytes, ext, kind }) => {
    const sha256 = digest(bytes);
    writeFileSync(join(dir, 'a', `${sha256}.${ext}`), bytes);
    return {
      sha256,
      url: `/a/${sha256}.${ext}`,
      bytes: bytes.length,
      kind,
      phase: kind === 'music' ? 'stream' : 'ready',
      tiers: ['*'],
    };
  });
  const totals = emptyTotals();
  for (const entry of entries) {
    totals.desktop[entry.phase].bytes += entry.bytes;
    totals.desktop[entry.phase].files += 1;
  }
  writeFileSync(
    join(dir, 'assets', 'cache-plan.json'),
    JSON.stringify({
      version: 1,
      gameId: '',
      buildId: '',
      built: '2026-11-02T20:00:00.000Z',
      sdkVersion: '',
      tiers: ['desktop'],
      entries,
      totals,
    }),
  );
  return dir;
}

function addJob(deps: ReturnType<typeof world>['deps'], jobId: string, gameId: string, ticket: string): void {
  const original = deps.db.select().from(schema.jobs).where(eq(schema.jobs.id, ids.job)).get()!;
  deps.db
    .insert(schema.jobs)
    .values({
      ...original,
      id: jobId,
      gameId,
      state: 'running',
      aiurRunId: null,
      aiurRepo: null,
      aiurIssueNumber: null,
      aiurSpendCapMicroUsd: null,
      idempotencyKey: null,
      terminalAt: null,
      releasedAt: null,
    })
    .run();
  deps.db
    .insert(schema.jobProjections)
    .values({
      jobId,
      daemonSlug: 'fixture',
      ticket,
      stage: 'final_tests',
      stageText: 'Final tests',
      lifecycle: 'completed',
      updatedAt: '2026-11-02T20:00:00.000Z',
    })
    .run();
}

async function publishFixture(
  deps: ReturnType<typeof world>['deps'],
  jobId: string,
  dir: string,
  sha: string,
): Promise<string> {
  await stageArtifact(deps, jobId, sha, archiveOf(dir));
  const outcome = await publishStaged(deps, jobId);
  expect(outcome).toMatchObject({ state: 'done' });
  return deps.db.select().from(schema.builds).where(eq(schema.builds.jobId, jobId)).get()!.id;
}

function plan(deps: ReturnType<typeof world>['deps'], gameId: string, buildId: string): CachePlan {
  return cachePlanSchema.parse(
    JSON.parse(readFileSync(join(deps.config.gamesRoot, gameId, buildId, 'assets', 'cache-plan.json'), 'utf8')),
  );
}

describe('handheld export files', () => {
  it.each([false, true])('keeps the package out of the web cache plan (private assets: %s)', async (privateAssets) => {
    const { deps } = world();
    const root = deps.config.gamesRoot;
    const buildId = 'handheld-build';
    const files = builtFiles(join(root, ids.game, buildId));
    const pack = Buffer.from('handheld package bytes');
    const receipt = Buffer.from('{"filename":"game-mini.ogmpak"}\n');
    mkdirSync(join(files, 'handheld'));
    writeFileSync(join(files, 'handheld', 'game-mini.ogmpak'), pack);
    writeFileSync(join(files, 'handheld', 'game-mini.ogmpak.json'), receipt);

    await completeBuildCache({
      root,
      files,
      gameId: ids.game,
      buildId,
      previousBuildId: null,
      sdkVersion: '^1.0.0',
      privateAssets,
    });

    const sourcePaths = plan(deps, ids.game, buildId).entries.map(({ sourcePath }) => sourcePath);
    expect(sourcePaths).toContain('index.html');
    expect(sourcePaths).not.toContain('handheld/game-mini.ogmpak');
    expect(sourcePaths).not.toContain('handheld/game-mini.ogmpak.json');
    expect(existsSync(join(root, '_a'))).toBe(!privateAssets);
    expect(existsSync(join(root, '_a', `${digest(pack)}.ogmpak`))).toBe(false);
    expect(existsSync(join(root, '_a', `${digest(receipt)}.json`))).toBe(false);
    expect(readFileSync(join(files, 'handheld', 'game-mini.ogmpak'))).toEqual(pack);
    expect(readFileSync(join(files, 'handheld', 'game-mini.ogmpak.json'))).toEqual(receipt);
  });
});

describe('draft cache plans', () => {
  it('does not preload the editor gallery when a player starts the game', async () => {
    const { deps } = world();
    completeRun(deps);
    const dir = cachedBuild([]);
    const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as Record<string, unknown>;
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ ...manifest, uiLibrary: 'ui-library/index.html' }));
    mkdirSync(join(dir, 'ui-library/assets'), { recursive: true });
    writeFileSync(join(dir, 'ui-library/index.html'), '<link href="gallery.css">');
    writeFileSync(join(dir, 'ui-library/gallery.css'), '.chip { color: red }');
    writeFileSync(join(dir, 'ui-library/assets/chip.css'), '.chip { color: red }');
    const buildId = await publishFixture(deps, ids.job, dir, SHA);
    expect(existsSync(join(deps.config.gamesRoot, ids.game, buildId, 'ui-library/index.html'))).toBe(true);
    expect(plan(deps, ids.game, buildId).entries.some((entry) => entry.sourcePath?.startsWith('ui-library/'))).toBe(
      false,
    );
    const other = world();
    completeRun(other.deps);
    const unrelated = cachedBuild([]);
    mkdirSync(join(unrelated, 'ui-library'));
    writeFileSync(join(unrelated, 'ui-library/game.js'), 'game code');
    const otherId = await publishFixture(other.deps, ids.job, unrelated, SHA);
    expect(plan(other.deps, ids.game, otherId).entries.some((entry) => entry.sourcePath === 'ui-library/game.js')).toBe(
      true,
    );
  });

  it('counts each asset once for a repeated Mini tier', async () => {
    const { deps } = world();
    const root = deps.config.gamesRoot;
    const sprite = Buffer.from('mini sprite');
    const dir = cachedBuild([{ bytes: sprite, ext: 'png', kind: 'sprite' }]);
    const planPath = join(dir, 'assets', 'cache-plan.json');
    const readPlan = () => cachePlanSchema.parse(JSON.parse(readFileSync(planPath, 'utf8')));
    const original = readPlan();
    writeFileSync(
      planPath,
      JSON.stringify({ ...original, tiers: ['mini', 'mini'], totals: { ...original.totals, mini: emptyTotals().low } }),
    );

    await completeBuildCache({
      root,
      files: dir,
      gameId: ids.game,
      buildId: 'mini',
      previousBuildId: null,
      sdkVersion: '1',
    });
    const completed = readPlan();
    expect(completed.totals.mini?.ready).toEqual({ bytes: sprite.length, files: 1 });

    const image = Buffer.from('display image');
    const path = `${digest(image)}.png`;
    writeFileSync(join(dir, path), image);
    await storeDisplayImageBlobs(root, dir, {
      logo: { width: 1, height: 1, sources: { avif: [], webp: [], png: [{ width: 1, path }] } },
    });
    const boot = completed.totals.mini!.boot;
    expect(readPlan().totals.mini?.boot).toEqual({ bytes: boot.bytes + image.length, files: boot.files + 1 });
  });

  it('keeps build references inside the draft rather than exposing shared addresses (#1197)', async () => {
    const { deps } = world();
    completeRun(deps);
    const dir = cachedBuild([]);
    writeFileSync(
      join(dir, 'index.html'),
      '<!doctype html><script type="module" src="./assets/main.js"></script>' +
        '<link rel="modulepreload" href="assets/main.js"><link rel="preload" href="/assets/main.js">\n',
    );
    const buildId = await publishFixture(deps, ids.job, dir, SHA);
    const html = readFileSync(join(deps.config.gamesRoot, ids.game, buildId, 'index.html'), 'utf8');
    expect(html).not.toMatch(/\/\/a\//u);
    expect(html).toContain('src="./assets/main.js"');
    expect(html).toContain('href="assets/main.js"');
    expect(html).toContain('href="/assets/main.js"');
  });

  /* The SDK's Vite plugin inlines the manifest; its media paths must stay valid inside the draft. */
  it('publishes a bundle with an inlined logo and loading screen whose ready handshake passes (#1250)', async () => {
    const { deps } = world();
    completeRun(deps);
    const dir = cachedBuild([]);
    const inlined = {
      ...(JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as Record<string, unknown>),
      logo: 'media/logo.png',
      loading: { portrait: 'media/loading-portrait.png', landscape: 'media/loading-landscape.png' },
    };
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify(inlined));
    mkdirSync(join(dir, 'media'));
    for (const name of ['logo', 'loading-portrait', 'loading-landscape'])
      writeFileSync(join(dir, 'media', `${name}.png`), `${name} bytes`);
    const prefix = 'globalThis.manifest=';
    writeFileSync(join(dir, 'assets', 'main.js'), `${prefix}${JSON.stringify(inlined)};\n`);
    const buildId = await publishFixture(deps, ids.job, dir, SHA);
    const main = readFileSync(join(deps.config.gamesRoot, ids.game, buildId, 'assets', 'main.js'), 'utf8');
    const published = JSON.parse(main.slice(prefix.length, -2)) as Record<string, unknown>;
    expect(published).toMatchObject({
      logo: 'media/logo.png',
      loading: { portrait: 'media/loading-portrait.png' },
    });
    const ready = { v: 1, id: 'ready-1', t: 'ready', payload: { protocol: 1, manifest: published, marks: [] } };
    expect(gameToHostSchema.safeParse(ready).error?.issues).toBeUndefined();
  });

  /* Two URLs for one module make the browser run it twice: Dusk Helm booted a second game whose hello no host answered
     (BridgeError: timeout) and whose state the lazy chunks bound to, so the shell never saw a first frame (#1260). */
  it('gives an entry that lazy chunks import back one URL everywhere, so the game boots once (#1260)', async () => {
    const { deps } = world();
    completeRun(deps);
    const dir = cachedBuild([]);
    writeFileSync(join(dir, 'index.html'), '<!doctype html><script type="module" src="/assets/main.js"></script>\n');
    writeFileSync(join(dir, 'assets', 'main.js'), 'export const state={};import("./World.js");\n');
    writeFileSync(join(dir, 'assets', 'World.js'), 'import{state}from"./main.js";import"./util.js";\n');
    writeFileSync(join(dir, 'assets', 'util.js'), 'export const u=1;\n');
    const buildId = await publishFixture(deps, ids.job, dir, SHA);
    const read = (path: string) => readFileSync(join(deps.config.gamesRoot, ids.game, buildId, path), 'utf8');
    const urls = new Map(plan(deps, ids.game, buildId).entries.map((entry) => [entry.sourcePath, entry.url]));
    expect(urls.get('assets/main.js')).toBe('assets/main.js');
    expect(urls.get('assets/World.js')).toBe('assets/World.js');
    expect(read('index.html')).toContain('src="/assets/main.js"');
    expect(read('assets/World.js')).toContain('from"./main.js"');
    expect(read('assets/main.js')).toContain('import("./World.js")');
    expect(urls.get('assets/util.js')).toBe('assets/util.js');
  });

  it('preserves draft-relative names without modifying external URLs (#1197)', async () => {
    const { deps } = world();
    completeRun(deps);
    const dir = cachedBuild([]);
    const data = '{"sprites":[]}\n';
    writeFileSync(join(dir, 'assets', 'data.json'), data);
    // What Vite emits for `new URL('assets/data.json', document.baseURI)` in a chunk under assets/: every Dusk Helm
    // bundle became `assets//a/<hash>.json` and the game stuck on its loading layer.
    writeFileSync(
      join(dir, 'assets', 'main.js'),
      'fetch(new URL("assets/data.json",document.baseURI).href);fetch("data.json");' +
        'fetch("https://cdn.example/assets/data.json");\n',
    );
    const buildId = await publishFixture(deps, ids.job, dir, SHA);
    const main = readFileSync(join(deps.config.gamesRoot, ids.game, buildId, 'assets', 'main.js'), 'utf8');
    expect(main).toBe(
      'fetch(new URL("assets/data.json",document.baseURI).href);fetch("data.json");' +
        'fetch("https://cdn.example/assets/data.json");\n',
    );
  });

  it('isolates draft blobs, records lineage, and retains assets in live builds', async () => {
    const { deps } = world();
    completeRun(deps);
    const sharedMusic = Buffer.from('shared music');
    const firstSprite = Buffer.from('first sprite');
    const secondSprite = Buffer.from('second sprite');
    const sharedHash = digest(sharedMusic);
    const firstHash = digest(firstSprite);
    const secondHash = digest(secondSprite);

    const firstBuild = await publishFixture(
      deps,
      ids.job,
      cachedBuild([
        { bytes: sharedMusic, ext: 'mp3', kind: 'music' },
        { bytes: firstSprite, ext: 'png', kind: 'sprite' },
      ]),
      SHA,
    );

    const secondJob = 'j_00000000-0000-4000-8000-000000000004';
    addJob(deps, secondJob, ids.game, '13');
    const secondBuild = await publishFixture(
      deps,
      secondJob,
      cachedBuild([
        { bytes: sharedMusic, ext: 'mp3', kind: 'music' },
        { bytes: secondSprite, ext: 'png', kind: 'sprite' },
      ]),
      'f'.repeat(40),
    );

    const otherGame = 'g_00000000-0000-4000-8000-000000000099';
    deps.db
      .insert(schema.games)
      .values({
        id: otherGame,
        ownerId: ids.user,
        title: 'Other game',
        visibility: 'private',
        repoVisibility: 'private',
        createdAt: '2026-11-02T20:00:00.000Z',
      })
      .run();
    ensureMainBranch(deps.sqlite, otherGame, {
      id: 'b_01H7KMW81X8QF3B2N5D6V9C0AZ',
      now: new Date('2026-11-02T20:00:00.000Z'),
    });
    const otherJob = 'j_00000000-0000-4000-8000-000000000005';
    addJob(deps, otherJob, otherGame, '14');
    const otherBuild = await publishFixture(
      deps,
      otherJob,
      cachedBuild([{ bytes: sharedMusic, ext: 'mp3', kind: 'music' }]),
      'd'.repeat(40),
    );

    expect(existsSync(join(deps.config.gamesRoot, '_a'))).toBe(false);
    for (const [gameId, buildId] of [
      [ids.game, firstBuild],
      [ids.game, secondBuild],
      [otherGame, otherBuild],
    ]) {
      expect(existsSync(join(deps.config.gamesRoot, gameId, buildId, 'a', `${sharedHash}.mp3`))).toBe(true);
    }

    const firstPlan = plan(deps, ids.game, firstBuild);
    const secondPlan = plan(deps, ids.game, secondBuild);
    const otherPlan = plan(deps, otherGame, otherBuild);
    expect(firstPlan).toMatchObject({ gameId: ids.game, buildId: firstBuild, sdkVersion: '^1.0.0' });
    expect(firstPlan.lineage).toBeUndefined();
    const firstCode = firstPlan.entries.filter(({ kind }) => kind === 'code');
    expect(firstCode.find(({ sourcePath }) => sourcePath === 'assets/main.js')?.url).toBe('assets/main.js');
    const indexHtml = readFileSync(join(deps.config.gamesRoot, ids.game, firstBuild, 'index.html'), 'utf8');
    expect(indexHtml).toContain('src="./assets/main.js"');
    expect(indexHtml).not.toMatch(/\/\/a\//u);
    expect(secondPlan.lineage).toEqual({
      previousBuildId: firstBuild,
      added: [secondHash],
      removed: [firstHash],
      addedBytes: { desktop: secondSprite.length, mobile: 0, low: 0 },
    });
    expect(otherPlan).toMatchObject({ gameId: otherGame, buildId: otherBuild });
    expect(otherPlan.lineage).toBeUndefined();

    await collectBuildArtifact(deps, firstBuild);
    expect(existsSync(join(deps.config.gamesRoot, ids.game, secondBuild, 'a', `${sharedHash}.mp3`))).toBe(true);
    expect(existsSync(join(deps.config.gamesRoot, ids.game, secondBuild, 'a', `${secondHash}.png`))).toBe(true);
    expect(existsSync(join(deps.config.gamesRoot, ids.game, firstBuild, 'a', `${firstHash}.png`))).toBe(false);
  });

  it('refuses bytes that do not match their content address before publishing the build', async () => {
    const { deps } = world();
    completeRun(deps);
    const dir = cachedBuild([{ bytes: Buffer.from('expected'), ext: 'png', kind: 'sprite' }]);
    const [file] = readdirSync(join(dir, 'a'));
    writeFileSync(join(dir, 'a', file!), 'different');

    await stageArtifact(deps, ids.job, SHA, archiveOf(dir));
    await expect(publishStaged(deps, ids.job)).resolves.toEqual({
      state: 'failed',
      reason: 'cache_plan_assets_mismatch',
    });
    expect(existsSync(join(deps.config.gamesRoot, '_a'))).toBe(false);
  });

  it('serializes lineage through concurrent branch publishes', async () => {
    const { deps } = world();
    completeRun(deps);
    const seedBuild = await publishFixture(
      deps,
      ids.job,
      cachedBuild([{ bytes: Buffer.from('seed'), ext: 'png', kind: 'sprite' }]),
      SHA,
    );
    const secondJob = 'j_00000000-0000-4000-8000-000000000006';
    const thirdJob = 'j_00000000-0000-4000-8000-000000000007';
    addJob(deps, secondJob, ids.game, '15');
    addJob(deps, thirdJob, ids.game, '16');
    await Promise.all([
      stageArtifact(
        deps,
        secondJob,
        'a'.repeat(40),
        archiveOf(cachedBuild([{ bytes: Buffer.from('second'), ext: 'png', kind: 'sprite' }])),
      ),
      stageArtifact(
        deps,
        thirdJob,
        'b'.repeat(40),
        archiveOf(cachedBuild([{ bytes: Buffer.from('third'), ext: 'png', kind: 'sprite' }])),
      ),
    ]);

    await expect(Promise.all([publishStaged(deps, secondJob), publishStaged(deps, thirdJob)])).resolves.toEqual([
      expect.objectContaining({ state: 'done' }),
      expect.objectContaining({ state: 'done' }),
    ]);

    const secondBuild = deps.db.select().from(schema.builds).where(eq(schema.builds.jobId, secondJob)).get()!.id;
    const thirdBuild = deps.db.select().from(schema.builds).where(eq(schema.builds.jobId, thirdJob)).get()!.id;
    const latestBuild = deps.db.select().from(schema.branches).where(eq(schema.branches.id, ids.main)).get()!
      .latestBuildId!;
    const priorConcurrentBuild = latestBuild === secondBuild ? thirdBuild : secondBuild;
    expect(plan(deps, ids.game, priorConcurrentBuild).lineage?.previousBuildId).toBe(seedBuild);
    expect(plan(deps, ids.game, latestBuild).lineage?.previousBuildId).toBe(priorConcurrentBuild);
  });
});
