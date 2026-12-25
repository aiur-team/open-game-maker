import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';

import { buildRefKey, FsCdnTarget } from '@ogm/asset-cdn';
import { schema } from '@ogm/db';
import sharp from 'sharp';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';

import { handle, type Env } from '../../../games-cdn/src/index.js';
import { CONTENT_TYPES } from '../../../../packages/asset-cdn/src/content-types.js';
import { testTempDir } from '../../../../scripts/test/temp-directories.js';
import { createApp } from '../../src/app/app.js';
import { scanRoutes } from '../../src/app/routes-scan.js';
import { uploadOrServeLocally } from '../../src/builds/publish-failure.js';
import { uploadLive } from '../../src/builds/upload-live.js';
import type { GameMedia } from '../../src/games/media.js';
import { storedCards } from '../../src/games/published-card.js';
import { signPlayToken } from '../../src/play-tokens/token.js';
import { storePublishedCards } from '../../src/promotions/cards.js';
import { startGameListing } from '../../src/promotions/listing.js';
import { asUser, installUsers, makeApp, makeDeps, type TestUser } from '../helpers.js';
import { ids, insertBuild, now, publish, setup } from '../release-fixtures.js';

const TOKEN = 'promotion-token-for-tests-0123456789';
const SECRET = 'play-token-secret-of-at-least-32-bytes';
const player: TestUser = {
  kind: 'user',
  userId: 'u-invited',
  displayName: 'Invited',
  email: 'invited@example.test',
  platformRole: 'none',
  capability: 'player',
};

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
const keyOf = (text: string, ext: string) => `${sha256(text)}.${ext}`;

const storeDir = testTempDir('ogm-private-card-store-');
const env: Env = {
  PLAY_TOKEN_SECRET: SECRET,
  APP_ORIGINS: '',
  BUCKET: {
    get: async (key) => {
      try {
        const bytes = readFileSync(join(storeDir, key));
        return {
          body: new Blob([bytes]).stream(),
          size: bytes.length,
          httpMetadata: { contentType: CONTENT_TYPES[key.split('.')[1]!] },
          text: async () => bytes.toString('utf8'),
        };
      } catch {
        return null;
      }
    },
  },
};

let server: Server;
let gamesOrigin: string;
beforeAll(async () => {
  server = createServer(async (request, response) => {
    const answer = await handle(new Request(`${gamesOrigin}${request.url}`, { method: request.method }), env);
    response.writeHead(answer.status, Object.fromEntries(answer.headers));
    response.end(Buffer.from(await answer.arrayBuffer()));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  gamesOrigin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function writeVariants(folder: string, label: string) {
  const keys: string[] = [];
  const sources = Object.fromEntries(
    (['avif', 'webp', 'png'] as const).map((ext) => {
      const body = `${label}-${ext}`;
      const name = `${sha256(body)}.${ext}`;
      const rel = `media/ogm-variants/${name}`;
      writeFileSync(join(folder, rel), body);
      keys.push(name);
      return [ext, [{ width: 320, path: rel }]];
    }),
  );
  return { image: { width: 640, height: 360, sources }, keys };
}

function buildPrivateGame(releaseState: 'coming_soon' | 'released', targetDir = testTempDir('ogm-private-card-')) {
  const { deps: studio, source } = setup();
  studio.db.update(schema.games).set({ visibility: 'private', releaseState }).run();
  const buildId = ids.build;
  insertBuild(studio, source, { id: buildId });
  studio.sqlite.prepare('UPDATE branches SET latest_build_id = ? WHERE id = ?').run(buildId, ids.main);
  const folder = join(studio.config.gamesRoot, ids.game, buildId);
  for (const dir of ['assets', 'design', 'media', 'media/ogm-variants']) {
    mkdirSync(join(folder, dir), { recursive: true });
  }
  const files = {
    logo: `logo-${releaseState}`,
    cover: `cover-${releaseState}`,
    trailer: `trailer-${releaseState}`,
    html: `<h1>secret-${releaseState}</h1>`,
    js: `console.log("secret-${releaseState}");`,
    bin: `secret-binary-${releaseState}`,
    loading: `loading-img-${releaseState}`,
    music: `loading-mp3-${releaseState}`,
  };
  writeFileSync(join(folder, 'media', 'logo.png'), files.logo);
  writeFileSync(join(folder, 'media', 'thumbnail.png'), files.cover);
  writeFileSync(join(folder, 'media', 'trailer-landscape.mp4'), files.trailer);
  writeFileSync(join(folder, 'media', 'loading.png'), files.loading);
  writeFileSync(join(folder, 'media', 'loading.mp3'), files.music);
  writeFileSync(join(folder, 'index.html'), files.html);
  writeFileSync(join(folder, 'game.js'), files.js);
  writeFileSync(join(folder, 'assets', 'secret.bin'), files.bin);
  writeFileSync(join(folder, 'design', 'design.json'), '{"schemaVersion":1,"globals":{},"entities":{}}');
  const logoSmall = writeVariants(folder, `logo-small-${releaseState}`);
  const coverSmall = writeVariants(folder, `cover-small-${releaseState}`);
  const tileSmall = writeVariants(folder, `tile-small-${releaseState}`);
  const loadingSmall = writeVariants(folder, `loading-small-${releaseState}`);
  writeFileSync(
    join(folder, 'manifest.json'),
    JSON.stringify({
      logo: 'media/logo.png',
      description: 'Private preview',
      loading: { landscape: 'media/loading.png' },
      loadingMusic: 'media/loading.mp3',
    }),
  );
  writeFileSync(
    join(folder, '.ogm-display.json'),
    JSON.stringify({
      images: {
        'media/logo.png': logoSmall.image,
        'media/thumbnail.png': coverSmall.image,
        'media/tile-portrait.png': tileSmall.image,
        'media/loading.png': loadingSmall.image,
      },
      slotImages: {
        tile: { mode: 'per-ratio', variants: { 'phone-portrait': 'media/tile-portrait.png' } },
        loading: { mode: 'per-ratio', variants: { desktop: 'media/loading.png' } },
      },
    }),
  );
  writeFileSync(
    join(folder, 'assets', 'cache-plan.json'),
    JSON.stringify({
      entries: [
        { sha256: sha256(files.html), url: 'index.html', sourcePath: 'index.html', bytes: files.html.length },
        { sha256: sha256(files.js), url: 'game.js', sourcePath: 'game.js', bytes: files.js.length },
        {
          sha256: sha256(files.bin),
          url: 'assets/secret.bin',
          sourcePath: 'assets/secret.bin',
          bytes: files.bin.length,
        },
      ],
    }),
  );
  const store = new FsCdnTarget(targetDir);
  studio.assetCdn = store;
  studio.frameRuntimeSource = 'var OGMFrameRuntime = {};';
  const expectedKeys = [
    keyOf(files.logo, 'png'),
    keyOf(files.cover, 'png'),
    keyOf(files.trailer, 'mp4'),
    ...logoSmall.keys,
    ...coverSmall.keys,
    ...tileSmall.keys,
  ].sort();
  return { studio, store, folder, buildId, files, expectedKeys };
}

async function listKeys(store: FsCdnTarget): Promise<string[]> {
  const keys: string[] = [];
  for await (const { key } of store.list()) keys.push(key);
  return keys.sort();
}

async function syncComingSoonToProd(studio: ReturnType<typeof setup>['deps']) {
  const prod = makeDeps();
  Object.assign(prod.config, {
    promotionToken: TOKEN,
    playTokenSecret: SECRET,
    gamesOrigin,
    gamesRoot: '/nonexistent',
    publicApiOrigin: 'http://localhost',
  });
  installUsers(prod, [player]);
  prod.db
    .insert(schema.games)
    .values({
      id: ids.game,
      ownerId: ids.user,
      title: 'Game',
      slug: 'castle-game',
      githubPath: 'games/castle-game',
      visibility: 'private',
      releaseState: 'coming_soon',
      repoVisibility: 'private',
      createdAt: now,
    })
    .run();
  prod.db.insert(schema.gameEarlyAccess).values({ gameId: ids.game, userId: player.userId }).run();
  const prodApp = createApp(prod);
  await scanRoutes(prodApp, { deps: prod, role: 'prod' });

  Object.assign(studio.config, {
    identitySource: 'prod',
    prodApiUrl: 'https://prod.example.test',
    promotionToken: TOKEN,
  });
  const synced: Promise<Response>[] = [];
  vi.stubGlobal('fetch', (url: URL, init: RequestInit) => {
    synced.push(Promise.resolve(prodApp.request(url.pathname, init)));
    return synced.at(-1)!;
  });
  startGameListing(studio).stop();
  await vi.waitFor(() => expect(synced).toHaveLength(1));
  vi.unstubAllGlobals();
  expect((await synced[0]!).status).toBe(200);
  return prodApp;
}

it('uploads only card pictures and trailer for a private coming-soon game and serves them behind a pass', async () => {
  vi.stubEnv('OGM_ASSET_CDN_PRIVATE_GAMES', '');
  const { studio, store, folder, buildId, files, expectedKeys } = buildPrivateGame('coming_soon', storeDir);

  await uploadOrServeLocally(studio, folder, ids.game, buildId);
  const live = await uploadLive(
    { assetCdn: store, frameRuntimeSource: studio.frameRuntimeSource, config: studio.config, log: studio.log },
    studio.sqlite,
    {},
    () => undefined,
  );
  expect(live).toEqual({ uploaded: 0, failed: 0 });
  expect(await listKeys(store)).toEqual([]);

  await storePublishedCards(studio);
  const uploaded = await listKeys(store);
  expect(uploaded).toEqual(expectedKeys);
  expect(uploaded).not.toContain(keyOf(files.html, 'html'));
  expect(uploaded).not.toContain(keyOf(files.js, 'js'));
  expect(uploaded).not.toContain(keyOf(files.bin, 'bin'));
  expect(uploaded).not.toContain(keyOf(files.loading, 'png'));
  expect(uploaded).not.toContain(keyOf(files.music, 'mp3'));
  expect(uploaded).not.toContain(buildRefKey(ids.game, buildId));

  const prodApp = await syncComingSoonToProd(studio);
  const list = await prodApp.request('/api/v1/games', { headers: asUser(player.userId) });
  const { games } = (await list.json()) as { games: (GameMedia & { id: string })[] };
  const card = games.find(({ id }) => id === ids.game)!;
  const urls = [
    [card.logoUrl, files.logo],
    [card.coverUrl, files.cover],
    [card.logoImage?.sources.webp[0]?.path, 'logo-small-coming_soon-webp'],
    [card.coverImage?.sources.avif[0]?.path, 'cover-small-coming_soon-avif'],
    [card.trailerUrl, files.trailer],
  ] as const;
  for (const [url, expected] of urls) {
    expect(url).toBeDefined();
    const ok = await fetch(url!);
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe(expected);
    expect((await fetch(url!.split('?')[0]!)).status).toBe(403);
  }

  const nowSeconds = Math.floor(Date.now() / 1000);
  const { token } = signPlayToken(SECRET, { gameId: ids.game, buildId, userId: player.userId }, nowSeconds);
  expect((await fetch(`${gamesOrigin}/g/${ids.game}/${buildId}/index.html?t=${token}`)).status).toBe(404);
});

it('uploads only card files for a private released game not on the allow list, never its build', async () => {
  vi.stubEnv('OGM_ASSET_CDN_PRIVATE_GAMES', 'g_other');
  const { studio, store, folder, buildId, expectedKeys } = buildPrivateGame('released');
  const { app } = await makeApp(studio);
  expect((await publish(app, buildId)).status).toBe(201);

  await uploadOrServeLocally(studio, folder, ids.game, buildId);
  expect(await listKeys(store)).toEqual([]);

  await storePublishedCards(studio);
  expect(await listKeys(store)).toEqual(expectedKeys);
});

it('gives a build from before link previews its preview picture', async () => {
  const { studio, store, folder } = buildPrivateGame('coming_soon');
  const picture = sharp({ create: { width: 1600, height: 900, channels: 3, background: '#336699' } });
  writeFileSync(join(folder, 'media', 'thumbnail.png'), await picture.png().toBuffer());
  await storePublishedCards(studio);
  const media = JSON.parse(storedCards(studio.db, [ids.game]).get(ids.game)!.media) as GameMedia;
  const file = media.socialImageUrl!.replace('card/', '');
  expect(file).toMatch(/^[0-9a-f]{64}\.jpg$/u);
  expect(await listKeys(store)).toContain(file);
  const variants = readFileSync(join(folder, 'media', 'ogm-variants', file));
  expect(await sharp(variants).metadata()).toMatchObject({ width: 1200, height: 630 });
});
