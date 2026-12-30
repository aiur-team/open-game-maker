import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { FrameList } from '@ogm/asset-cdn';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

// The real games Worker in front of the real API: what a frame on the public address gets for an unreleased build.
import { handle, type Env } from '../../games-cdn/src/index.js';
import { signPlayToken } from '../src/play-tokens/token.js';
import { asUser, installUsers, makeApp, type TestUser } from './helpers.js';
import { ids, insertBuild, setup } from './release-fixtures.js';

const SECRET = 'play-token-secret-of-at-least-32-bytes';
const STUDIO = 'https://studio.example';
const HOUR = 3_600;
const now = () => Math.floor(Date.now() / 1000);
const sha256 = (bytes: string | Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const player: TestUser = {
  kind: 'user',
  userId: 'u_player',
  displayName: 'Player',
  email: 'player@example.test',
  platformRole: 'none',
  capability: 'player',
};
const otherMaker: TestUser = { ...player, userId: 'u_other', email: 'other@example.test', capability: 'creator' };
const PAGE = '<!doctype html><title>Draft</title>';
const ART = 'unreleased art';

/** A listed game whose released build is served, and a newer one that only its maker may have. */
async function world() {
  const { deps, source } = setup();
  installUsers(deps, [player, otherMaker]);
  deps.config.playTokenSecret = SECRET;
  deps.frameRuntimeSource = 'var OGMFrameRuntime = {};';
  deps.db.update(schema.games).set({ visibility: 'listed' }).run();
  const served = insertBuild(deps, source, { id: ids.build });
  const draft = insertBuild(deps, source, { id: ids.build2 });
  deps.sqlite.prepare('UPDATE branches SET latest_build_id = ? WHERE id = ?').run(served, ids.main);
  const root = join(deps.config.gamesRoot, ids.game, draft);
  mkdirSync(join(root, 'assets'));
  const files = { 'index.html': PAGE, 'art.png': ART };
  for (const [path, text] of Object.entries(files)) writeFileSync(join(root, path), text);
  const entries = Object.entries(files).map(([path, text]) => ({
    url: path,
    sourcePath: path,
    sha256: sha256(text),
    bytes: text.length,
  }));
  writeFileSync(join(root, 'assets', 'cache-plan.json'), JSON.stringify({ entries }));
  const { app } = await makeApp(deps);
  vi.stubGlobal('fetch', async (input: URL, init: RequestInit) => {
    expect(input.origin).toBe(STUDIO);
    expect(input.search).not.toContain('t=');
    return app.request(input.pathname + input.search, init);
  });
  const env: Env = {
    BUCKET: { get: async () => null, head: async () => null },
    PLAY_TOKEN_SECRET: SECRET,
    APP_ORIGINS: 'https://app.example',
    STUDIO_API_ORIGIN: STUDIO,
  };
  const worker = (file: string, token: string, build = draft) =>
    handle(new Request(`https://games.example/g/${ids.game}/${build}/${file}${token && `?t=${token}`}`), env);
  const ask = (user: string, buildId: string) =>
    app.request(`/api/v1/games/${ids.game}/play-token`, {
      method: 'POST',
      headers: { ...asUser(user), 'content-type': 'application/json' },
      body: JSON.stringify({ buildId }),
    });
  const direct = (file: string, token?: string, build = draft) =>
    app.request(`/api/v1/build-files/${ids.game}/${build}/${file}`, {
      headers: { ...asUser(ids.user), ...(token ? { 'x-ogm-play-token': token } : {}) },
    });
  return { deps, env, served, draft, worker, ask, direct };
}

const tokenOf = async (response: Response) => ((await response.json()) as { token: string }).token;

it('gives the maker every file of an unreleased build through the games Worker, whole and without uploading it', async () => {
  const { worker, ask, draft } = await world();
  const token = await tokenOf(await ask(ids.user, draft));
  const entry = await worker('index.html', token);
  expect(entry.status).toBe(200);
  // The entry runs the runtime that the list names, and only the app may show it.
  expect(entry.headers.get('content-security-policy')).toContain('frame-ancestors https://app.example');
  const list = await worker('files.json', token);
  const listBytes = await list.text();
  const { files } = JSON.parse(listBytes) as FrameList;
  expect(await entry.text()).toContain(files['__ogm_frame_runtime.js']!.key.slice(0, 64));
  expect(Object.keys(files)).toEqual(expect.arrayContaining(['art.png', 'index.html?frameObserver=2']));
  for (const { key, bytes } of Object.values(files)) {
    const file = await worker(key, token);
    expect(file.headers.get('access-control-allow-origin')).toBe('*');
    const body = new Uint8Array(await file.arrayBuffer());
    expect([body.length, sha256(body)]).toEqual([bytes, key.slice(0, 64)]);
  }
  expect((await worker(`files.json?have=${sha256(listBytes)}&t=${token}`, '')).status).toBe(204);
  expect((await worker(`${sha256('not in this build')}.png`, token)).status).toBe(404);
});

it('never gives a player, or the maker of another game, an unreleased build or one of its files', async () => {
  const { worker, ask, direct, served, draft } = await world();
  for (const user of [player.userId, otherMaker.userId]) {
    expect((await ask(user, draft)).status).toBe(404);
    // What they may have, a token for the released build, opens nothing of the other one.
    const token = await tokenOf(await ask(user, served));
    for (const file of ['index.html', 'files.json', `${sha256(ART)}.png`]) {
      expect((await worker(file, token)).status).toBe(403);
      expect((await direct(file, token)).status).toBe(404);
    }
  }
});

it('gives no file without a token that is good now, not even to the signed-in maker', async () => {
  const { deps, direct, draft } = await world();
  const build = { gameId: ids.game, buildId: draft, userId: ids.user };
  const good = signPlayToken(SECRET, build, now()).token;
  const expired = signPlayToken(SECRET, build, now() - HOUR).token;
  const forged = signPlayToken('another-secret-of-at-least-32-bytes!', build, now()).token;
  expect((await direct('files.json', good)).status).toBe(200);
  for (const token of [undefined, 'x', 'x.y', expired, forged])
    expect((await direct('files.json', token)).status).toBe(404);
  // A build that is gone stays gone, whatever is still kept of it.
  deps.db.update(schema.builds).set({ artifact: 'gc' }).where(eq(schema.builds.id, draft)).run();
  expect((await direct('files.json', good)).status).toBe(404);
});
