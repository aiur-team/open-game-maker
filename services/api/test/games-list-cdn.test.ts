import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { FsCdnTarget } from '@ogm/asset-cdn';
import { describe, expect, it } from 'vitest';

import { testTempDir } from '../../../scripts/test/temp-directories.js';
import type { GameMedia } from '../src/games/media.js';
import { storePublishedCards } from '../src/promotions/cards.js';
import { asUser, installUsers, makeApp, type TestUser } from './helpers.js';
import { ids, insertBuild, publish, setup } from './release-fixtures.js';

const WORKER = 'https://games.example.test';
const SECRET = 'play-token-secret-of-at-least-32-bytes';
const player: TestUser = {
  kind: 'user',
  userId: 'u-player',
  displayName: 'Player',
  email: 'player@example.test',
  platformRole: 'none',
  capability: 'player',
};

/** A studio with two released versions of a listed game; the second one is live. */
async function studioList() {
  const { deps: studio, source } = setup();
  studio.sqlite.exec("UPDATE games SET visibility = 'listed'");
  installUsers(studio, [player]);
  const storeDir = testTempDir('ogm-list-cdn-');
  studio.assetCdn = new FsCdnTarget(storeDir);
  Object.assign(studio.config, { gamesCdnOrigin: WORKER, playTokenSecret: SECRET });
  const { app } = await makeApp(studio);
  const [v1, v2] = ['1', '2'].map((n) => ({ buildId: `${ids.build.slice(0, -1)}${n}` })) as [Build, Build];
  for (const { buildId } of [v1, v2]) {
    insertBuild(studio, source, { id: buildId });
    const folder = join(studio.config.gamesRoot, ids.game, buildId);
    mkdirSync(join(folder, 'media'));
    writeFileSync(join(folder, 'media', 'thumbnail.png'), `cover of ${buildId}`);
    writeFileSync(join(folder, 'media', 'trailer-landscape.mp4'), `trailer of ${buildId}`);
    await publish(app, buildId);
  }
  const card = async () => {
    const answer = await app.request('/api/v1/games', { headers: asUser(player.userId) });
    const { games } = (await answer.json()) as { games: (GameMedia & { id: string })[] };
    return games.find(({ id }) => id === ids.game)!;
  };
  /** What the games Worker has under this address. */
  const read = (url: string | undefined) => readFileSync(join(storeDir, new URL(url!).pathname.slice(6)), 'utf8');
  return { studio, v1, v2, card, read, folder: join(studio.config.gamesRoot, ids.game, v2.buildId) };
}
type Build = { buildId: string };
const onWorker = (url: string | undefined) => url?.startsWith(`${WORKER}/card/`);

describe("the studio's own list, for a browser that keeps what it has (#4099)", () => {
  it('takes the picture and the trailer from the games Worker once they are there, and from this host before', async () => {
    const { studio, v2, card, read } = await studioList();
    const before = await card();
    expect(before.coverUrl).toContain(v2.buildId);
    await storePublishedCards(studio);
    const { coverUrl, trailerUrl } = await card();
    expect([onWorker(coverUrl), onWorker(trailerUrl)]).toEqual([true, true]);
    expect([read(coverUrl), read(trailerUrl)]).toEqual([`cover of ${v2.buildId}`, `trailer of ${v2.buildId}`]);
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
    expect(w.read(ready.sources.avif[0]!.path)).toBe('small avif');
    // One PNG is enough for a list: every browser that plays the games reads WebP.
    expect([ready.sources.webp.length, ready.sources.png.length]).toEqual([2, 1]);
    writeFileSync(sidecar, JSON.stringify({ pending: true }));
    expect((await w.card()).coverImage).toEqual(ready);
  });
});
