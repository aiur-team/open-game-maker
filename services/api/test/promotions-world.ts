import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';

import { FsCdnTarget } from '@ogm/asset-cdn';
import { afterAll, afterEach, beforeAll, vi } from 'vitest';

// The Worker that players read games from: prod has to find a version there before it makes it live.
import { handle, type Env } from '../../games-cdn/src/index.js';
import { CONTENT_TYPES } from '../../../packages/asset-cdn/src/content-types.js';
import { testTempDir } from '../../../scripts/test/temp-directories.js';
import { createApp } from '../src/app/app.js';
import { scanRoutes } from '../src/app/routes-scan.js';
import { uploadBuildObjects } from '../src/builds/publish-failure.js';
import type { GameMedia } from '../src/games/media.js';
import { storeProof } from '../src/input-checks/gate.js';
import { buildFilesHash, inputCheckPublicKey } from '../src/input-checks/record.js';
import type { PromotionBundle } from '../src/promotions/bundle.js';
import { asUser, installUsers, INTERNAL_TOKEN, makeApp, makeDeps, type TestUser } from './helpers.js';
import { designDoc, ids, insertBuild, publish, setup } from './release-fixtures.js';

export const TOKEN = 'promotion-token-for-tests-0123456789';
const SECRET = 'play-token-secret-of-at-least-32-bytes';
export const player: TestUser = {
  kind: 'user',
  userId: 'u-player',
  displayName: 'Player',
  email: 'player@example.test',
  platformRole: 'none',
  capability: 'player',
};

export const storeDir = testTempDir('ogm-promotions-store-');
export const store = new FsCdnTarget(storeDir);
export const stored = (key: string) => {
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
export async function world() {
  // The Worker keeps a build's file list for a minute, so no two tests may share a build.
  worlds += 1;
  const builds = [1, 2].map((n) => `${ids.build.slice(0, -3)}${worlds * 10 + n + 100}`);
  const { deps: studio, source } = setup();
  delete studio.inputChecks;
  studio.config.inputCheckKeyFile = join(testTempDir('ogm-promotions-key-'), 'key.pem');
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
  for (const buildId of builds)
    storeProof(studio, {
      ...{ kind: 'check', gameId: ids.game, buildId, at: 'today', passed: true },
      files: buildFilesHash(studio, ids.game, buildId),
    });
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
  delete prod.inputChecks;
  prod.config.inputCheckPublicKey = inputCheckPublicKey(studio);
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
  return { studio, studioApp, prod, app, v1, v2, promote, send, bundleOf, open, card, history };
}
