import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';

import { NullRepoProvisioner } from '../../src/games/repo-provisioner.js';
import { logoWordmark } from '../../src/new-game/logo-wordmark.js';
import { asUser, installUsers, makeApp, makeDeps, type TestUser } from '../helpers.js';

const creator = (userId: string): TestUser => ({
  kind: 'user',
  userId,
  displayName: userId,
  email: `${userId}@example.test`,
  platformRole: 'none',
  capability: 'creator',
});
const owner = creator('owner');
const stranger = creator('stranger');

async function setup() {
  const deps = makeDeps();
  installUsers(deps, [owner, stranger]);
  deps.registry.repoProvisioner = new NullRepoProvisioner();
  const { app } = await makeApp(deps);
  const get = (path: string, who = owner) => app.request(path, { headers: asUser(who.userId) });
  const post = (path: string, json: unknown, who = owner) =>
    app.request(path, {
      method: 'POST',
      headers: { ...asUser(who.userId), 'Content-Type': 'application/json' },
      body: JSON.stringify(json),
    });
  return { deps, app, get, post };
}

async function seedLogoPacks(assetsRoot: string) {
  const original = await readFile(
    new URL(
      '../../../../packages/asset-cards/test/fixtures/library/packs/kenney-mini-dungeon/collection.card.json',
      import.meta.url,
    ),
    'utf8',
  );
  for (const id of ['kenney-mini-dungeon', 'kenney-mini-characters']) {
    const directory = join(assetsRoot, 'packs', id);
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, 'collection.card.json'), original.replaceAll('kenney-mini-dungeon', id));
    await writeFile(join(directory, 'icon.png'), 'synthetic pack image');
  }
}

async function finishGeneration(workspace: string, id: string, missing?: 'empty' | 'sparse') {
  const color = (background: string, size: number) =>
    sharp({ create: { width: size, height: size, channels: 4, background } })
      .png()
      .toBuffer();
  const colors = await Promise.all(
    ['red', 'blue', 'white', 'yellow']
      .slice(0, missing === 'empty' ? 3 : 4)
      .map((background, index) => color(background, index === 3 && missing === 'sparse' ? 1 : 102)),
  );
  const sheet = await sharp({ create: { width: 256, height: 256, channels: 4, background: '#00000000' } })
    .composite(
      colors.map((input, index) => ({ input, left: 13 + (index % 2) * 128, top: 13 + Math.floor(index / 2) * 128 })),
    )
    .png()
    .toBuffer();
  const directory = join(workspace, '.gm-mock', 'new-game-logos');
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, `${id}.png`), sheet);
  await writeFile(
    join(workspace, '.gm-mock', 'done', `${id}.json`),
    JSON.stringify({ ok: true, model: 'codex-cli', cost_usd: 0 }),
  );
}

const wizard = '/api/v1/new-game/logos';
const games = '/api/v1/games';
const wordmark = { aiGenerated: false, source: 'ogm-wordmark' };
const generated = { aiGenerated: true, source: 'mock-broker/codex-cli' };

describe('New Game logos', () => {
  it('pins the seen option across late generation and promotes the default through the real game routes', async () => {
    const { deps, app, get, post } = await setup();
    const workspace = (deps.config.newGameLogoWorkspace = join(deps.config.gamesRoot, 'logo-queue'));
    deps.config.assetsRoot = join(deps.config.gamesRoot, 'assets');
    await seedLogoPacks(deps.config.assetsRoot);
    const title = 'Lantern & <Bay>';
    const response = await post(wizard, { title, lookId: 'kenney-colormap' });
    expect(response.status).toBe(202);
    const batch = await response.json();
    expect(batch).toMatchObject({
      status: 'pending',
      options: [{ index: 0, meta: wordmark }, { index: 1 }, { index: 2 }, { index: 3 }],
    });
    const { id } = batch;
    const row = deps.db.select().from(schema.newGameLogoRequests).where(eq(schema.newGameLogoRequests.id, id)).get()!;
    const queued = JSON.parse(await readFile(join(workspace, '.gm-mock', 'requests', `${id}.json`), 'utf8'));
    expect(queued).toMatchObject({
      kind: 'new-game-logo',
      title,
      expiresAt: Date.parse(row.createdAt) + 20 * 60 * 1000,
      refs: expect.arrayContaining([expect.stringContaining('/packs/kenney-mini-dungeon/')]),
      referenceCards: expect.arrayContaining([
        { path: 'packs/kenney-mini-dungeon/collection.card.json', sha256: expect.stringMatching(/^[a-f\d]{64}$/u) },
      ]),
    });
    expect((await get(`${wizard}/${id}`, stranger)).status).toBe(404);
    expect((await get(batch.options[1].url, stranger)).status).toBe(404);
    const preview = Buffer.from(await (await get(batch.options[1].url)).arrayBuffer());
    expect((await sharp(preview).metadata()).format).toBe('png');

    const create = (index?: number, who = owner) =>
      post(
        games,
        {
          title,
          repoVisibility: 'private',
          logo: { requestId: id, ...(index === undefined ? {} : { index }) },
        },
        who,
      );
    expect((await create(1, stranger)).status).toBe(404);
    const pinned = await create(1);
    const skipped = await post(games, { title, repoVisibility: 'private', logo: { lookId: 'kenney-colormap' } });
    expect([pinned.status, skipped.status]).toEqual([201, 201]);
    const pinnedGame = await pinned.json();
    const skippedGame = await skipped.json();
    const fallback = await (await get(`${games}/${skippedGame.id}`)).json();
    expect(fallback.logoMeta).toEqual(wordmark);

    await finishGeneration(workspace, id);
    const upgraded = await (await get(`${wizard}/${id}`)).json();
    expect(upgraded).toMatchObject({
      status: 'ready',
      options: [{ index: 4, meta: generated }, { index: 5 }, { index: 6 }, { index: 7 }],
    });
    const pinnedDetail = await (await get(`${games}/${pinnedGame.id}`)).json();
    expect(pinnedDetail.logoMeta).toEqual(wordmark);
    expect(Buffer.from(await (await get(pinnedDetail.logoUrl)).arrayBuffer())).toEqual(preview);
    const skippedDetail = await (await get(`${games}/${skippedGame.id}`)).json();
    expect(skippedDetail.logoMeta).toEqual(generated);
    const firstGenerated = await get(upgraded.options[0].url);
    expect(firstGenerated.status).toBe(200);
    expect(Buffer.from(await (await get(skippedDetail.logoUrl)).arrayBuffer())).toEqual(
      Buffer.from(await firstGenerated.arrayBuffer()),
    );
    expect((await app.request(skippedDetail.logoUrl)).status).toBe(401);
    expect((await get(skippedDetail.logoUrl, stranger)).status).toBe(404);

    deps.db
      .update(schema.games)
      .set({ releaseState: 'coming_soon', visibility: 'listed' })
      .where(eq(schema.games.id, skippedGame.id))
      .run();
    const list = await (await get(games, stranger)).json();
    expect(list.games).toEqual([
      expect.objectContaining({ id: skippedGame.id, logoUrl: skippedDetail.logoUrl, logoMeta: generated }),
    ]);
    expect((await get(skippedDetail.logoUrl, stranger)).status).toBe(200);
  });

  it('gives a skipped or unavailable look a saved PNG while preserving callers outside the wizard', async () => {
    const { get, post } = await setup();
    const input = { title: 'W'.repeat(120), repoVisibility: 'private' };
    const created = await (await post(games, { ...input, logo: {} })).json();
    const saved = await (await get(`${games}/${created.id}`)).json();
    expect(saved).toMatchObject({ logoUrl: expect.any(String), logoMeta: wordmark });
    const image = await get(saved.logoUrl);
    expect(image.headers.get('content-type')).toBe('image/png');
    const { data, info } = await sharp(Buffer.from(await image.arrayBuffer()))
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const opaqueColumns = new Set<number>();
    for (let byte = 3; byte < data.length; byte += 4)
      if (data[byte] !== 0) opaqueColumns.add(Math.floor(byte / 4) % info.width);
    expect(Math.min(...opaqueColumns)).toBeGreaterThan(8);
    expect(Math.max(...opaqueColumns)).toBeLessThan(info.width - 8);
    const generic = await (await post(games, input)).json();
    expect((await (await get(`${games}/${generic.id}`)).json()).logoUrl).toBeUndefined();
  });

  it('loads selected logo requests in one query for the Games list', async () => {
    const { deps, get, post } = await setup();
    for (const title of ['Lantern Bay', 'Moonlit Forest']) {
      expect((await post(games, { title, repoVisibility: 'private', logo: {} })).status).toBe(201);
    }
    const prepare = vi.spyOn(deps.sqlite, 'prepare');
    const list = await (await get(games)).json();
    expect(list.games).toEqual(
      expect.arrayContaining(
        ['Lantern Bay', 'Moonlit Forest'].map((title) =>
          expect.objectContaining({ title, logoUrl: expect.any(String), logoMeta: wordmark }),
        ),
      ),
    );
    expect(prepare.mock.calls.filter(([sql]) => /from\s+"new_game_logo_requests"/iu.test(String(sql)))).toHaveLength(1);
  });

  it('varies the fallback artwork across batches while keeping each option stable', async () => {
    const render = (seed: string) =>
      Promise.all(Array.from({ length: 4 }, (_, index) => logoWordmark('Lantern Bay', seed, index)));
    const first = await render('kenney-colormap:calm:batch-one');
    const refreshed = await render('kenney-colormap:calm:batch-two');
    expect(refreshed.some((option) => first.every((original) => !original.equals(option)))).toBe(true);
    expect(await render('kenney-colormap:calm:batch-one')).toEqual(first);
  });

  it('preserves the build flag for artwork with a baked logo', async () => {
    const { deps, get, post } = await setup();
    const { id } = await (await post(games, { title: 'Lantern Bay', repoVisibility: 'private', logo: {} })).json();
    const build = join(deps.config.gamesRoot, id, 'baked-logo');
    await mkdir(build, { recursive: true });
    await writeFile(join(build, '.complete'), '');
    await writeFile(join(build, 'manifest.json'), JSON.stringify({ logoInArt: true }));
    deps.db
      .insert(schema.branches)
      .values({
        id: 'main-branch',
        gameId: id,
        name: 'main',
        gitRef: 'main',
        latestBuildId: 'baked-logo',
        status: 'active',
        createdBy: owner.userId,
        createdAt: new Date().toISOString(),
      })
      .run();
    expect(await (await get(`${games}/${id}`)).json()).toMatchObject({ logoInArt: true, logoMeta: wordmark });
    expect(await (await get(games)).json()).toMatchObject({ games: [{ id, logoInArt: true, logoMeta: wordmark }] });
  });

  it('shows a readable wordmark for an invisible title', async () => {
    const bytes = await logoWordmark('\u200b', 'look', 0);
    const alpha = (await sharp(bytes).stats()).channels[3]!;
    expect(alpha.max).toBeGreaterThan(0);
  });

  it('does not ingest a finished sheet when reading an explicitly pinned wordmark', async () => {
    const { deps, get, post } = await setup();
    const workspace = (deps.config.newGameLogoWorkspace = join(deps.config.gamesRoot, 'logo-queue'));
    deps.config.assetsRoot = join(deps.config.gamesRoot, 'assets');
    await seedLogoPacks(deps.config.assetsRoot);
    const title = 'Lantern Bay';
    const { id } = await (await post(wizard, { title, lookId: 'kenney-colormap' })).json();
    const game = await (
      await post(games, { title, repoVisibility: 'private', logo: { requestId: id, index: 1 } })
    ).json();
    await finishGeneration(workspace, id);
    const put = vi.spyOn(deps.blobStore, 'put');
    const detail = await (await get(`${games}/${game.id}`)).json();
    expect(detail.logoMeta).toEqual(wordmark);
    expect(put).not.toHaveBeenCalled();
  });

  it('keeps completed generated artwork even when the first poll is after the queue deadline', async () => {
    const { deps, get, post } = await setup();
    const workspace = (deps.config.newGameLogoWorkspace = join(deps.config.gamesRoot, 'logo-queue'));
    deps.config.assetsRoot = join(deps.config.gamesRoot, 'assets');
    await seedLogoPacks(deps.config.assetsRoot);
    const { id } = await (await post(wizard, { title: 'Lantern Bay', lookId: 'kenney-colormap' })).json();
    await finishGeneration(workspace, id);
    deps.db
      .update(schema.newGameLogoRequests)
      .set({ createdAt: new Date(Date.now() - 21 * 60 * 1000).toISOString() })
      .where(eq(schema.newGameLogoRequests.id, id))
      .run();
    const batch = await (await get(`${wizard}/${id}`)).json();
    expect(batch).toMatchObject({
      status: 'ready',
      options: Array.from({ length: 4 }, (_, index) => ({ index: index + 4, meta: generated })),
    });
  });

  it('allows a receipt to arrive just after the generation deadline', async () => {
    const { deps, get, post } = await setup();
    const workspace = (deps.config.newGameLogoWorkspace = join(deps.config.gamesRoot, 'logo-queue'));
    deps.config.assetsRoot = join(deps.config.gamesRoot, 'assets');
    await seedLogoPacks(deps.config.assetsRoot);
    const { id } = await (await post(wizard, { title: 'Lantern Bay', lookId: 'kenney-colormap' })).json();
    deps.db
      .update(schema.newGameLogoRequests)
      .set({ createdAt: new Date(Date.now() - 20 * 60 * 1000 - 1).toISOString() })
      .where(eq(schema.newGameLogoRequests.id, id))
      .run();
    expect(await (await get(`${wizard}/${id}`)).json()).toMatchObject({ status: 'pending' });
    await finishGeneration(workspace, id);
    expect(await (await get(`${wizard}/${id}`)).json()).toMatchObject({
      status: 'ready',
      options: Array.from({ length: 4 }, (_, index) => ({ index: index + 4, meta: generated })),
    });
  });

  it('keeps fallback images usable on a storage error and expires the failed generation', async () => {
    const { deps, get, post } = await setup();
    const workspace = (deps.config.newGameLogoWorkspace = join(deps.config.gamesRoot, 'logo-queue'));
    deps.config.assetsRoot = join(deps.config.gamesRoot, 'assets');
    await seedLogoPacks(deps.config.assetsRoot);
    const { id } = await (await post(wizard, { title: 'Storage retry', lookId: 'kenney-colormap' })).json();
    await finishGeneration(workspace, id);
    const put = vi.spyOn(deps.blobStore, 'put').mockRejectedValue(new Error('storage unavailable'));
    expect(await (await get(`${wizard}/${id}`)).json()).toMatchObject({
      status: 'pending',
      options: [expect.objectContaining({ meta: wordmark }), expect.anything(), expect.anything(), expect.anything()],
    });
    put.mockClear();
    deps.db
      .update(schema.newGameLogoRequests)
      .set({ createdAt: new Date(Date.now() - 21 * 60 * 1000).toISOString() })
      .where(eq(schema.newGameLogoRequests.id, id))
      .run();
    expect(await (await get(`${wizard}/${id}`)).json()).toMatchObject({
      status: 'ready',
      options: [expect.objectContaining({ meta: wordmark }), expect.anything(), expect.anything(), expect.anything()],
    });
    expect(put).toHaveBeenCalledTimes(4);
    put.mockClear();
    expect((await get(`${wizard}/${id}`)).status).toBe(200);
    expect(put).not.toHaveBeenCalled();
  });

  it('reserves the generation quota for broker work and still offers wordmarks after it is spent', async () => {
    const { deps, get, post } = await setup();
    const title = 'Lantern Bay';
    for (let attempt = 0; attempt < 7; attempt += 1) {
      expect((await post(wizard, { title, refresh: true })).status).toBe(200);
    }

    const workspace = (deps.config.newGameLogoWorkspace = join(deps.config.gamesRoot, 'logo-queue'));
    deps.config.assetsRoot = join(deps.config.gamesRoot, 'assets');
    await seedLogoPacks(deps.config.assetsRoot);
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const response = await post(wizard, { title, lookId: 'unavailable-look', refresh: true });
      expect(response.status).toBe(200);
      expect((await response.json()).options[0].meta).toEqual(wordmark);
    }
    const request = { title, lookId: 'kenney-colormap', refresh: true };
    for (let attempt = 0; attempt < 6; attempt += 1) {
      expect((await post(wizard, request)).status).toBe(202);
    }
    const response = await post(wizard, request);
    expect(response.status).toBe(200);
    const fallback = await response.json();
    expect(fallback).toMatchObject({
      status: 'ready',
      options: Array.from({ length: 4 }, (_, index) => ({ index, meta: wordmark })),
    });
    expect((await get(fallback.options[0].url)).status).toBe(200);
    expect(await readdir(join(workspace, '.gm-mock', 'requests'))).toHaveLength(6);
  });

  it.each(['empty', 'sparse'] as const)(
    'keeps the usable wordmarks if the generator supplies a(n) %s logo',
    async (missing) => {
      const { deps, get, post } = await setup();
      const workspace = (deps.config.newGameLogoWorkspace = join(deps.config.gamesRoot, 'logo-queue'));
      deps.config.assetsRoot = join(deps.config.gamesRoot, 'assets');
      await seedLogoPacks(deps.config.assetsRoot);
      const { id } = await (await post(wizard, { title: 'Empty logo', lookId: 'kenney-colormap' })).json();
      await finishGeneration(workspace, id, missing);
      const batch = await (await get(`${wizard}/${id}`)).json();
      expect(batch.status).toBe('ready');
      expect(batch.options.map((option: { meta: unknown }) => option.meta)).toEqual(Array(4).fill(wordmark));
    },
  );
});
