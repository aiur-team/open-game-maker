import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';

import { buildRefKey, FsCdnTarget } from '@ogm/asset-cdn';
import { schema } from '@ogm/db';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

// The Worker that players read games from: prod has to find a version there before it makes it live.
import { handle, type Env } from '../../games-cdn/src/index.js';
import { CONTENT_TYPES } from '../../../packages/asset-cdn/src/content-types.js';
import { testTempDir } from '../../../scripts/test/temp-directories.js';
import { createApp } from '../src/app/app.js';
import { scanRoutes } from '../src/app/routes-scan.js';
import { uploadBuildObjects } from '../src/builds/publish-failure.js';
import type { GameMedia } from '../src/games/media.js';
import type { PromotionBundle } from '../src/promotions/bundle.js';
import { storePublishedCards } from '../src/promotions/cards.js';
import { startGameListing } from '../src/promotions/listing.js';
import { asUser, installUsers, INTERNAL_TOKEN, makeApp, makeDeps, type TestUser } from './helpers.js';
import { designDoc, ids, insertBuild, publish, setup } from './release-fixtures.js';

const TOKEN = 'promotion-token-for-tests-0123456789';
const SECRET = 'play-token-secret-of-at-least-32-bytes';
const player: TestUser = {
  kind: 'user',
  userId: 'u-player',
  displayName: 'Player',
  email: 'player@example.test',
  platformRole: 'none',
  capability: 'player',
};

const storeDir = testTempDir('ogm-promotions-store-');
const store = new FsCdnTarget(storeDir);
const stored = (key: string) => {
  try {
    return readFileSync(join(storeDir, key));
  } catch {
    return null;
  }
};
const env: Env = {
  PLAY_TOKEN_SECRET: SECRET,
  APP_ORIGINS: '',
  BUCKET: {
    get: async (key) => {
      const bytes = stored(key);
      return (
        bytes && {
          body: new Blob([bytes]).stream(),
          size: bytes.length,
          httpMetadata: { contentType: CONTENT_TYPES[key.split('.')[1]!] },
          text: async () => bytes.toString('utf8'),
        }
      );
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
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

let worlds = 0;
/** A studio with two released versions of a listed game on the games Worker, and a prod that knows only the accounts. */
async function world() {
  // The Worker keeps a build's file list for a minute, so no two tests may share a build.
  worlds += 1;
  const builds = [1, 2].map((n) => `${ids.build.slice(0, -3)}${worlds * 10 + n + 100}`);
  const { deps: studio, source } = setup();
  studio.sqlite.exec("UPDATE games SET visibility = 'listed'");
  for (const id of builds) {
    insertBuild(studio, source, { id });
    const folder = join(studio.config.gamesRoot, ids.game, id);
    const page = `<h1>${id} ${Math.random()}</h1>`;
    const sha256 = createHash('sha256').update(page).digest('hex');
    const entries = [{ sha256, url: 'index.html', sourcePath: 'index.html', bytes: page.length }];
    for (const name of ['assets', 'design', 'media']) mkdirSync(join(folder, name));
    writeFileSync(join(folder, 'media', 'thumbnail.png'), `cover of ${id}`);
    writeFileSync(join(folder, 'media', 'trailer-landscape.mp4'), `trailer of ${id}`);
    writeFileSync(
      join(folder, 'manifest.json'),
      JSON.stringify({ description: 'A castle', inputs: { actions: { jump: 'button' } } }),
    );
    writeFileSync(join(folder, 'index.html'), page);
    writeFileSync(join(folder, 'assets', 'cache-plan.json'), JSON.stringify({ entries }));
    writeFileSync(join(folder, 'design', 'design.json'), JSON.stringify(designDoc()));
    const frameRuntimeSource = 'var OGMFrameRuntime = {};';
    await uploadBuildObjects({ ...studio, assetCdn: store, frameRuntimeSource }, folder, ids.game, id);
  }
  studio.assetCdn = store;
  const { app: studioApp } = await makeApp(studio);
  for (const id of builds) await publish(studioApp, id);
  const ask = async <T>(path: string) => {
    const url = `/internal/operator/games/castle-game/${path}`;
    return (await (await studioApp.request(url, { headers: { 'x-ogm-internal': INTERNAL_TOKEN } })).json()) as T;
  };
  const { releases } = await ask<{ releases: { version: string; buildId: string; manifestSha: string }[] }>(
    'promotion-releases',
  );
  const [v2, v1] = releases as [(typeof releases)[number], (typeof releases)[number]];

  const prod = makeDeps();
  Object.assign(prod.config, { promotionToken: TOKEN, playTokenSecret: SECRET, gamesOrigin });
  Object.assign(prod.config, { gamesRoot: '/nonexistent', publicApiOrigin: 'http://localhost' });
  installUsers(prod, [player]);
  // Exactly what prod mounts.
  const app = createApp(prod);
  await scanRoutes(app, { deps: prod, role: 'prod' });

  const send = (release: typeof v1, bundle: unknown, token = TOKEN) =>
    app.request('/internal/promotions', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        gameId: ids.game,
        version: release.version,
        manifestSha: release.manifestSha,
        idempotencyKey: `${ids.game}:${release.version}:${release.manifestSha}`,
        bundle,
      }),
    });
  const bundleOf = (release: typeof v1) => ask<PromotionBundle>(`promotion-bundle?version=${release.version}`);
  const promote = async (release: typeof v1) => send(release, await bundleOf(release));
  const passes = new Map<string, string>();
  /** What the player's app asks for before a game starts: is it there, its design, and the pass for its files. */
  const open = async (release: typeof v1) => {
    const as = { headers: { ...asUser(player.userId), 'content-type': 'application/json' } };
    const { games } = (await (await app.request('/api/v1/games', as)).json()) as {
      games: { id: string; title: string; publishedReleaseId?: string }[];
    };
    const { release: row } = await bundleOf(release);
    const at = `/api/v1/games/${ids.game}`;
    const design = await app.request(`${at}/builds/${release.buildId}/design?release=${row.id}`, as);
    const pass = await app.request(`${at}/play-token`, {
      ...as,
      method: 'POST',
      // As the app does: a running game shows the pass it holds to get the next one.
      body: JSON.stringify({ buildId: release.buildId, held: passes.get(release.buildId) }),
    });
    if (pass.ok) passes.set(release.buildId, ((await pass.json()) as { token: string }).token);
    return { title: games.find(({ id }) => id === ids.game)?.title, design: design.status, pass: pass.status };
  };
  /** The game in the player's list. */
  const card = async () => {
    const answer = await app.request('/api/v1/games', { headers: asUser(player.userId) });
    const { games } = (await answer.json()) as { games: (GameMedia & { id: string })[] };
    return games.find(({ id }) => id === ids.game);
  };
  const history = async () => {
    const headers = { authorization: `Bearer ${TOKEN}` };
    const answer = await app.request(`/internal/promotions?gameId=${ids.game}`, { headers });
    return ((await answer.json()) as { history: { version: string }[] }).history.map(({ version }) => version);
  };
  return { studio, prod, app, v1, v2, promote, send, bundleOf, open, card, history };
}

describe('game version promotion', () => {
  it('lets players open a new game, then its next version, then the one before again', async () => {
    const { studio, v1, v2, promote, send, open, history } = await world();
    expect(await open(v1)).toEqual({ title: undefined, design: 404, pass: 404 });

    const first = await promote(v1);
    expect(first.status).toBe(201);
    expect(await first.json()).toMatchObject({ changed: true, liveVersion: { version: v1.version } });
    expect(await open(v1)).toEqual({ title: 'Game', design: 200, pass: 200 });
    expect(await open(v2)).toEqual({ title: 'Game', design: 404, pass: 404 });

    const retry = await promote(v1);
    expect(retry.status).toBe(200);
    expect(await retry.json()).toMatchObject({ changed: false });

    studio.sqlite.exec("UPDATE games SET title = 'Castle'");
    expect((await promote(v2)).status).toBe(201);
    expect(await open(v2)).toEqual({ title: 'Castle', design: 200, pass: 200 });
    // Somebody who is still playing the version before keeps getting its files for a while.
    expect(await open(v1)).toEqual({ title: 'Castle', design: 404, pass: 200 });

    // Back without the studio: prod kept what came with the version.
    expect((await send(v1, undefined)).status).toBe(201);
    expect(await open(v1)).toEqual({ title: 'Game', design: 200, pass: 200 });
    expect(await open(v2)).toEqual({ title: 'Game', design: 404, pass: 404 });
    expect(await history()).toEqual([v1.version, v2.version, v1.version]);
  });

  it('serves the live manifest to devices', async () => {
    const { app, v1, promote } = await world();
    await promote(v1);
    const manifest = await app.request(`/api/v1/games/${ids.game}/manifest`, { headers: asUser(player.userId) });
    expect(await manifest.json()).toEqual({
      version: v1.version,
      manifestSha: v1.manifestSha,
      entries: [{ path: 'index.html', sha256: expect.stringMatching(/^[0-9a-f]{64}$/u), size: expect.any(Number) }],
    });
  });

  it('never lists a game again that an admin delisted on prod', async () => {
    const { prod, v1, v2, promote, open } = await world();
    await promote(v1);
    prod.sqlite.prepare('UPDATE games SET delisted_at = ?').run('2026-12-24T00:00:00.000Z');
    expect((await promote(v2)).status).toBe(201);
    expect(await open(v2)).toEqual({ title: undefined, design: 404, pass: 404 });
  });
});

/** The studio's minute, with `fetch` leading to prod. */
async function synced({ studio, app }: Pick<Awaited<ReturnType<typeof world>>, 'studio' | 'app'>) {
  Object.assign(studio.config, {
    identitySource: 'prod',
    prodApiUrl: 'https://prod.example.test',
    promotionToken: TOKEN,
  });
  const answers: Promise<Response>[] = [];
  vi.stubGlobal('fetch', (url: URL, init: RequestInit) => {
    answers.push(Promise.resolve(app.request(url.pathname, init)));
    return answers.at(-1)!;
  });
  startGameListing(studio).stop();
  await vi.waitFor(() => expect(answers).toHaveLength(1));
  vi.unstubAllGlobals();
  return (await answers[0]!).status;
}

describe('what prod shows of a game without its folder', () => {
  const read = async (url = '') => {
    const answer = await fetch(url);
    return [answer.status, answer.headers.get('content-type'), await answer.text()];
  };
  const cover = (release: { buildId: string }) => [200, 'image/png', `cover of ${release.buildId}`];

  it('has the card of the live version, with each picture behind a pass', async () => {
    const { app, v1, v2, promote, card } = await world();
    await promote(v1);
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-25T12:00:00.000Z') });
    const { coverUrl, ...shown } = (await card())!;
    expect(shown).toMatchObject({ tagline: 'A castle' });
    expect(await read(coverUrl)).toEqual(cover(v1));
    expect((await fetch(coverUrl!.split('?')[0]!)).status).toBe(403);
    // The same address for good, so that a browser never loads a picture again that it has.
    vi.setSystemTime(new Date('2027-12-29T12:00:00.000Z'));
    expect((await card())!.coverUrl).toBe(coverUrl);
    expect(await read(coverUrl)).toEqual(cover(v1));
    await promote(v2);
    expect(await read((await card())!.coverUrl)).toEqual(cover(v2));
    const controls = await app.request(`/api/v1/games/${ids.game}/controls`, { headers: asUser(player.userId) });
    expect(await controls.json()).toEqual({ inputs: { actions: { jump: 'button' } } });
  });

  it('gets the card of a version that was live before there were cards, but of no newer one', async () => {
    const w = await world();
    await w.send(w.v1, { ...(await w.bundleOf(w.v1)), card: undefined });
    await storePublishedCards(w.studio);
    await synced(w);
    expect((await w.card())!.coverUrl).toBeUndefined();
    const back = 'UPDATE games SET published_release_id = (SELECT id FROM releases WHERE build_id = ?)';
    w.studio.sqlite.prepare(back).run(w.v1.buildId);
    await storePublishedCards(w.studio);
    await synced(w);
    expect(await read((await w.card())!.coverUrl)).toEqual(cover(w.v1));
  });

  it('shows a coming game with its picture, and the trailer to somebody who may play it already', async () => {
    const w = await world();
    w.studio.sqlite.exec("UPDATE games SET release_state = 'coming_soon'");
    await storePublishedCards(w.studio);
    await synced(w);
    const { coverUrl, trailerUrl } = (await w.card())!;
    expect(await read(coverUrl)).toEqual(cover(w.v2));
    expect(trailerUrl).toBeUndefined();
    w.prod.db.insert(schema.gameEarlyAccess).values({ gameId: ids.game, userId: player.userId }).run();
    expect(await read((await w.card())!.trailerUrl)).toEqual([200, 'video/mp4', `trailer of ${w.v2.buildId}`]);
  });

  it('takes the smaller pictures when they are ready, and holds no version back for a picture', async () => {
    const w = await world();
    const folder = join(w.studio.config.gamesRoot, ids.game, w.v2.buildId);
    const path = `media/ogm-variants/${'a'.repeat(64)}`;
    const sources = Object.fromEntries(
      ['avif', 'webp', 'png'].map((type) => [type, [{ width: 320, path: `${path}.${type}` }]]),
    );
    const images = { 'media/thumbnail.png': { width: 640, height: 360, sources } };
    await storePublishedCards(w.studio);
    writeFileSync(join(folder, '.ogm-display.json'), JSON.stringify({ images }));
    expect((await w.promote(w.v2)).status).toBe(201);
    expect((await w.card())!.coverUrl).toBeUndefined();
    expect(w.studio.lines).toContainEqual(expect.objectContaining({ event: 'published_card_failed' }));

    mkdirSync(join(folder, 'media', 'ogm-variants'));
    for (const type of ['avif', 'webp', 'png']) writeFileSync(join(folder, `${path}.${type}`), `small ${type}`);
    await storePublishedCards(w.studio);
    await synced(w);
    const small = (await w.card())!.coverImage!.sources.webp[0]!.path;
    expect(await read(small)).toEqual([200, 'image/webp', 'small webp']);
    // The clean-up of the store keeps what a kept build names.
    const kept = readFileSync(join(folder, '.ogm-cdn-frame'), 'utf8').split('\n');
    const files = { png: `cover of ${w.v2.buildId}`, mp4: `trailer of ${w.v2.buildId}`, webp: 'small webp' };
    const keys = Object.entries(files).map(
      ([type, text]) => `${createHash('sha256').update(text).digest('hex')}.${type}`,
    );
    expect(kept).toEqual(expect.arrayContaining(keys));
    // While nothing changes, nothing is uploaded again.
    const put = vi.spyOn(store, 'head');
    await storePublishedCards(w.studio);
    expect(put).not.toHaveBeenCalled();
    put.mockRestore();
  });

  it("sends no picture of a private game, whose files never leave the studio's host", async () => {
    const w = await world();
    w.studio.sqlite.exec("UPDATE games SET visibility = 'private'");
    const [head, put] = [vi.spyOn(w.studio.assetCdn!, 'head'), vi.spyOn(w.studio.assetCdn!, 'put')];
    await storePublishedCards(w.studio);
    expect([head.mock.calls, put.mock.calls]).toEqual([[], []]);
    w.studio.sqlite.exec("UPDATE games SET visibility = 'listed'");
    await storePublishedCards(w.studio);
    expect(head).toHaveBeenCalled();
  });
});

describe("the studio's own list, for a browser that keeps what it has", () => {
  async function studioList() {
    const w = await world();
    Object.assign(w.studio.config, { gamesCdnOrigin: gamesOrigin, playTokenSecret: SECRET });
    installUsers(w.studio, [player]);
    const folder = join(w.studio.config.gamesRoot, ids.game, w.v2.buildId);
    const { app } = await makeApp(w.studio);
    const card = async () => {
      const answer = await app.request('/api/v1/games', { headers: asUser(player.userId) });
      const { games } = (await answer.json()) as { games: (GameMedia & { id: string })[] };
      return games.find(({ id }) => id === ids.game)!;
    };
    return { ...w, folder, card };
  }
  const read = async (url: string | undefined) => (await fetch(url!)).text();
  const onWorker = (url: string | undefined) => url?.startsWith(`${gamesOrigin}/card/`);

  it('takes the picture and the trailer from the games Worker once they are there, and from this host before', async () => {
    const { studio, v2, card } = await studioList();
    const before = await card();
    expect(before.coverUrl).toContain(v2.buildId);
    await storePublishedCards(studio);
    const { coverUrl, trailerUrl } = await card();
    expect([onWorker(coverUrl), onWorker(trailerUrl)]).toEqual([true, true]);
    expect([await read(coverUrl), await read(trailerUrl)]).toEqual([
      `cover of ${v2.buildId}`,
      `trailer of ${v2.buildId}`,
    ]);
  });

  it('keeps the address of a picture that a new version did not change, at once and after its card', async () => {
    const w = await studioList();
    const older = join(w.studio.config.gamesRoot, ids.game, w.v1.buildId);
    writeFileSync(join(older, 'media', 'thumbnail.png'), `cover of ${w.v2.buildId}`);
    const back = 'UPDATE games SET published_release_id = (SELECT id FROM releases WHERE build_id = ?)';
    w.studio.sqlite.prepare(back).run(w.v1.buildId);
    await storePublishedCards(w.studio);
    const first = await w.card();
    w.studio.sqlite.prepare(back).run(w.v2.buildId);
    const second = await w.card();
    expect(second.coverUrl).toBe(first.coverUrl);
    // The new trailer is not uploaded yet, so it still comes from this host.
    expect(onWorker(second.trailerUrl)).toBe(false);
    await storePublishedCards(w.studio);
    const third = await w.card();
    expect(third.coverUrl).toBe(first.coverUrl);
    expect(onWorker(third.trailerUrl)).toBe(true);
    expect(third.trailerUrl).not.toBe(first.trailerUrl);
  });

  it('shows the smaller pictures of the same cover while those of the new version are being made', async () => {
    const w = await studioList();
    mkdirSync(join(w.folder, 'media', 'ogm-variants'));
    const sources = Object.fromEntries(
      ['avif', 'webp', 'png'].map((type) => {
        const path = `media/ogm-variants/${createHash('sha256').update(`small ${type}`).digest('hex')}.${type}`;
        writeFileSync(join(w.folder, path), `small ${type}`);
        return [type, [320, 640].map((width) => ({ width, path }))];
      }),
    );
    const sidecar = join(w.folder, '.ogm-display.json');
    writeFileSync(sidecar, JSON.stringify({ images: { 'media/thumbnail.png': { width: 640, height: 360, sources } } }));
    await storePublishedCards(w.studio);
    const ready = (await w.card()).coverImage!;
    expect(await read(ready.sources.avif[0]!.path)).toBe('small avif');
    // One PNG is enough for a list: every browser that plays the games reads WebP.
    expect([ready.sources.webp.length, ready.sources.png.length]).toEqual([2, 1]);
    writeFileSync(sidecar, JSON.stringify({ pending: true }));
    expect((await w.card()).coverImage).toEqual(ready);
  });
});

describe('how prod lists games between promotions', () => {
  it("takes a game that its maker made private out of everybody's list, and renames it", async () => {
    const w = await world();
    await w.promote(w.v1);
    w.studio.sqlite.exec("UPDATE games SET title = 'Renamed'");
    expect(await synced(w)).toBe(200);
    expect(await w.open(w.v1)).toEqual({ title: 'Renamed', design: 200, pass: 200 });
    w.studio.sqlite.exec("UPDATE games SET visibility = 'private'");
    await synced(w);
    expect(await w.open(w.v1)).toEqual({ title: undefined, design: 404, pass: 404 });
  });

  it('shows a coming game, but not one whose version has not arrived', async () => {
    const w = await world();
    await synced(w);
    expect((await w.open(w.v1)).title).toBeUndefined();
    w.studio.sqlite.exec("UPDATE games SET release_state = 'coming_soon'");
    await synced(w);
    expect(await w.open(w.v1)).toEqual({ title: 'Game', design: 403, pass: 403 });
    // Out in the studio: here it stays "coming soon" until the version is there.
    w.studio.sqlite.exec("UPDATE games SET release_state = 'released', title = 'Castle'");
    await synced(w);
    expect(w.prod.sqlite.prepare('SELECT title, release_state FROM games').all()).toEqual([
      { title: 'Castle', release_state: 'coming_soon' },
    ]);
    await w.promote(w.v2);
    expect(await w.open(w.v2)).toEqual({ title: 'Castle', design: 200, pass: 200 });
  });

  it('sends the list again only when it changed, and not while the studio keeps the accounts', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { studio } = await world();
    const sent = vi.fn(async () => Response.json({}));
    vi.stubGlobal('fetch', sent);
    const listing = startGameListing(studio, 1_000);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(sent).not.toHaveBeenCalled();
    Object.assign(studio.config, {
      identitySource: 'prod',
      prodApiUrl: 'https://prod.example.test',
      promotionToken: TOKEN,
    });
    await vi.advanceTimersByTimeAsync(3_000);
    expect(sent).toHaveBeenCalledOnce();
    studio.sqlite.exec("UPDATE games SET title = 'Again'");
    await vi.advanceTimersByTimeAsync(3_000);
    expect(sent).toHaveBeenCalledTimes(2);
    listing.stop();
  });
});

describe('game version promotion refusals', () => {
  it('keeps the old version when a file of the new one is missing, and says which', async () => {
    const { v1, v2, promote, open, history } = await world();
    await promote(v1);
    const ref = JSON.parse(stored(buildRefKey(ids.game, v2.buildId))!.toString()) as { files: string };
    const { files } = JSON.parse(stored(ref.files)!.toString()) as { files: Record<string, { key: string }> };
    const lost = files['index.html']!.key;
    rmSync(join(storeDir, lost));
    const refused = await promote(v2);
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ error: 'build_not_verified', message: `object_missing:${lost}` });
    expect(await open(v1)).toEqual({ title: 'Game', design: 200, pass: 200 });
    expect(await history()).toEqual([v1.version]);
  });

  it('changes nothing at all when one row does not fit', async () => {
    const { prod, v1, v2, promote, send, bundleOf, open, history } = await world();
    await promote(v1);
    const bundle = await bundleOf(v2);
    bundle.game.title = 'Half a version';
    bundle.snapshot.headRev = -1;
    expect((await send(v2, bundle)).status).toBe(500);
    expect(await open(v1)).toEqual({ title: 'Game', design: 200, pass: 200 });
    expect(await history()).toEqual([v1.version]);
    expect(prod.sqlite.prepare('SELECT count(*) FROM builds').pluck().get()).toBe(1);
  });

  it('refuses a stranger, a bundle about something else, a changed manifest and a version it never served', async () => {
    const { v1, v2, send, bundleOf, history } = await world();
    const bundle = await bundleOf(v1);
    const answer = async (response: Response | Promise<Response>) => {
      const { error, message } = (await (await response).json()) as { error: string; message?: string };
      return [(await response).status, error, message].filter(Boolean);
    };
    expect(await answer(send(v1, bundle, 'wrong-token-0123456789'))).toEqual([401, 'unauthenticated']);
    expect(await answer(send(v2, bundle))).toEqual([400, 'bundle_invalid']);
    const other = { ...bundle, release: { ...bundle.release, gameId: 'g_other' } };
    expect(await answer(send(v1, other))).toEqual([400, 'bundle_invalid']);
    const changed = { ...bundle, manifest: '{"version":1,"entries":[]}\n' };
    expect(await answer(send(v1, changed))).toEqual([409, 'build_not_verified', 'manifest_hash_mismatch']);
    const untitled = { ...bundle.game, title: undefined };
    expect((await answer(send(v1, { ...bundle, game: untitled })))[0]).toBe(400);
    expect(await answer(send(v2, undefined))).toEqual([409, 'version_never_served']);
    expect(await history()).toEqual([]);
  });

  it('refuses while the games Worker does not have the build, or prod has no secret for it', async () => {
    const { prod, v1, promote } = await world();
    prod.config.playTokenSecret = 'another-secret-of-at-least-32-bytes!!';
    expect(await (await promote(v1)).json()).toMatchObject({ message: 'build_not_on_worker:403' });
    prod.config.playTokenSecret = 'short';
    expect(await (await promote(v1)).json()).toMatchObject({ error: 'promotion_not_configured' });
  });
});
