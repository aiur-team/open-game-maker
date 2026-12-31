import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { buildRefKey } from '@ogm/asset-cdn';
import { schema } from '@ogm/db';
import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';

import { ensureSocialImage } from '../src/builds/display-images.js';
import { storePublishedCards } from '../src/promotions/cards.js';
import { startGameListing } from '../src/promotions/listing.js';
import { asUser } from './helpers.js';
import { player, store, stored, storeDir, TOKEN, world } from './promotions-world.js';
import { ids } from './release-fixtures.js';

describe('game version promotion', () => {
  it('lets players open a new game, then its next version, then the one before again', async () => {
    const { studio, prod, v1, v2, promote, send, open, history } = await world();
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
    // A room still open on the version before may load its design again for a day (#4303).
    expect(prod.sqlite.prepare('SELECT build_id FROM replaced_published_designs').all()).toEqual([
      { build_id: v1.buildId },
    ]);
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

  it('sends no picture of a test or delisted game', async () => {
    const w = await world();
    const [head, put] = [vi.spyOn(w.studio.assetCdn!, 'head'), vi.spyOn(w.studio.assetCdn!, 'put')];
    w.studio.sqlite.exec('UPDATE games SET test = 1');
    await storePublishedCards(w.studio);
    w.studio.sqlite.exec("UPDATE games SET test = 0, delisted_at = '2026-12-24T00:00:00.000Z'");
    await storePublishedCards(w.studio);
    expect([head.mock.calls, put.mock.calls]).toEqual([[], []]);
  });
});

describe('the picture that prod gives a link to a game', () => {
  it('gives links to a version that is already live the picture with the logo, without a promotion', async () => {
    const w = await world();
    const folder = join(w.studio.config.gamesRoot, ids.game, w.v2.buildId);
    const plain = (width: number, height: number, background: string) =>
      sharp({ create: { width, height, channels: 3, background } })
        .png()
        .toBuffer();
    // A picture that could not be made once is tried again the next minute.
    await storePublishedCards(w.studio);
    writeFileSync(join(folder, 'media', 'thumbnail.png'), await plain(1200, 630, '#123'));
    writeFileSync(join(folder, 'media', 'logo.png'), await plain(400, 200, '#fd4'));
    writeFileSync(join(folder, 'manifest.json'), JSON.stringify({ logo: 'media/logo.png' }));
    // Promoted by a studio from before: the card names the picture of the art alone.
    const before = `${'b'.repeat(64)}.jpg`;
    const card = { buildId: w.v2.buildId, source: 'old', media: JSON.stringify({ socialImageUrl: `card/${before}` }) };
    expect((await w.send(w.v2, { ...(await w.bundleOf(w.v2)), card })).status).toBe(201);
    const image = async () => {
      const answer = await w.app.request(`/api/v1/link-preview/game/${ids.game}`);
      return ((await answer.json()) as { image: string }).image;
    };
    expect(await image()).toContain(before);

    await storePublishedCards(w.studio);
    await synced(w);
    const path = (await ensureSocialImage(folder))!;
    expect(await image()).toContain(`/card/${path.split('/').at(-1)}?`);
    expect(Buffer.from(await (await fetch(await image())).arrayBuffer())).toEqual(readFileSync(join(folder, path)));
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

  /* `gm promote` with an older copy of the tool or the studio sends no proof; anybody else cannot make one (#4531). */
  it('takes a version only with the studio’s own proof that people can play exactly this build', async () => {
    const { prod, v1, v2, send, bundleOf, promote, history } = await world();
    const bundle = await bundleOf(v2);
    const other = (await bundleOf(v1)).inputCheck!;
    const { body, signature } = bundle.inputCheck!;
    const edited = { body: body.replace('today', 'later'), signature };
    for (const inputCheck of [undefined, other, edited]) {
      const refused = await send(v2, { ...bundle, inputCheck });
      expect([refused.status, ((await refused.json()) as { error: string }).error]).toEqual([
        409,
        'input_check_required',
      ]);
    }
    const key = prod.config.inputCheckPublicKey;
    delete prod.config.inputCheckPublicKey;
    expect((await promote(v2)).status).toBe(503);
    prod.config.inputCheckPublicKey = key;
    expect(await history()).toEqual([]);
    expect((await promote(v2)).status).toBe(201);
  });

  it('takes a build that it served before without a proof, so that players can always go back', async () => {
    const { v1, v2, send, bundleOf, promote } = await world();
    expect((await promote(v1)).status).toBe(201);
    expect((await promote(v2)).status).toBe(201);
    const again = { ...(await bundleOf(v1)), inputCheck: undefined };
    const release = {
      ...again.release,
      id: `${again.release.id.slice(0, -1)}9`,
      version: '9.0.0',
      seq: 9,
      gitTag: 'v9',
    };
    const back = await send({ ...v1, version: '9.0.0' }, { ...again, release });
    expect(back.status).toBe(201);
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
