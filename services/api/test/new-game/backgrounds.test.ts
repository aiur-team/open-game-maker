import { randomUUID } from 'node:crypto';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { afterEach, expect, it, vi } from 'vitest';

import { NullRepoProvisioner } from '../../src/games/repo-provisioner.js';
import { portraitVariantId } from '../../src/new-game/background-portrait.js';
import { calmRetryId, hasCalmMiddle } from '../../src/new-game/backgrounds.js';
import { addFurtherOwner, asUser, installUsers, makeApp, makeDeps } from '../helpers.js';

// Kevin, 2026-12-20: Logo and Background tabs. "On Background, the current logo sits on top automatically", "The
// background prompt always asks for a calm middle. Check it in code on the result ... and retry once if it fails",
// and "The saved thumbnail keeps background and logo as separate layers".
const wizard = '/api/v1/new-game/logos';

let portraitJobsQueued: (() => Promise<void>) | undefined;
// Reading a game with a background queues its tall variant without waiting for it. A test that ends first would have the
// queue folder written back after its folders were removed (#3622).
afterEach(async () => {
  await portraitJobsQueued?.();
  portraitJobsQueued = undefined;
});

async function setup() {
  const deps = makeDeps();
  installUsers(
    deps,
    ['owner', 'stranger'].map((userId) => ({
      kind: 'user' as const,
      userId,
      displayName: userId,
      email: `${userId}@example.test`,
      platformRole: 'none' as const,
      capability: 'creator' as const,
    })),
  );
  deps.registry.repoProvisioner = new NullRepoProvisioner();
  const { app } = await makeApp(deps);
  const workspace = (deps.config.newGameLogoWorkspace = join(deps.config.gamesRoot, 'logo-queue'));
  const get = (path: string, user = 'owner') => app.request(path, { headers: asUser(user) });
  const post = (path: string, json: unknown, user = 'owner') =>
    app.request(path, {
      method: 'POST',
      headers: { ...asUser(user), 'Content-Type': 'application/json' },
      body: JSON.stringify(json),
    });
  const gm = (...parts: string[]) => join(workspace, '.gm-mock', ...parts);
  const finish = async (brokerId: string, png: Buffer) => {
    await Promise.all([mkdir(gm('new-game-logos'), { recursive: true }), mkdir(gm('done'), { recursive: true })]);
    await writeFile(gm('new-game-logos', `${brokerId}-0.png`), png);
    await writeFile(gm('done', `${brokerId}.json`), JSON.stringify({ ok: true, model: 'codex-cli', cost_usd: 0 }));
  };
  const queued = async (brokerId: string) => JSON.parse(await readFile(gm('requests', `${brokerId}.json`), 'utf8'));
  portraitJobsQueued = async () => {
    const jobs = deps.db
      .select()
      .from(schema.newGameLogoRequests)
      .where(eq(schema.newGameLogoRequests.kind, 'background-portrait'))
      .all();
    for (const { id } of jobs) await vi.waitFor(() => queued(id), { timeout: 10_000 });
  };
  return { deps, app, get, post, gm, finish, queued };
}

const noise = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, noise: { type: 'gaussian', mean: 128, sigma: 70 } } })
    .png()
    .toBuffer();

async function plate(middle: 'calm' | 'busy') {
  const busy = await noise(1536, 1024);
  if (middle === 'busy') return busy;
  const sky = await sharp({ create: { width: 900, height: 520, channels: 3, background: '#8fb8e8' } })
    .png()
    .toBuffer();
  return sharp(busy)
    .composite([{ input: sky, left: 318, top: 252 }])
    .png()
    .toBuffer();
}

async function logoPng() {
  const mark = await sharp({ create: { width: 100, height: 100, channels: 4, background: 'red' } })
    .png()
    .toBuffer();
  return sharp({ create: { width: 128, height: 128, channels: 4, background: '#00000000' } })
    .composite([{ input: mark, left: 14, top: 14 }])
    .png()
    .toBuffer();
}

it('measures the middle against the edges, so busy art in the logo area fails and a calm sky passes', async () => {
  expect(await hasCalmMiddle(await plate('calm'))).toBe(true);
  expect(await hasCalmMiddle(await plate('busy'))).toBe(false);
});

it('draws a background for the current logo at Low effort, with every choice so far in the prompt', async () => {
  const { get, post, gm, finish, queued } = await setup();
  const { id: logoId } = await (await post(wizard, { title: 'Lantern Bay', messages: ['a lantern'] })).json();
  await finish(logoId, await logoPng());
  expect((await (await get(`${wizard}/${logoId}`)).json()).status).toBe('ready');

  const context = {
    genre: 'Puzzle',
    world: 'Harbour town',
    sound: 'Calm, acoustic',
    assets: [{ id: 't1:a/b', name: 'Boat' }],
  };
  const background = { title: 'Lantern Bay', kind: 'background', logo: { requestId: logoId, index: 0 }, context };
  // A logo of someone else's, or a background named as the logo layer, cannot be attached.
  expect((await post(wizard, background, 'stranger')).status).toBe(404);
  const { id } = await (await post(wizard, background)).json();
  const request = await queued(id);
  const layer = join(await realpath(gm('uploads')), `${id}-logo.png`);
  expect(request).toMatchObject({
    plate: true,
    effort: 'low',
    aspect: '3:2',
    refs: [layer],
    direction: { genre: 'Puzzle', world: 'Harbour town', sound: 'Calm, acoustic', assets: ['Boat'] },
  });
  expect(request).not.toHaveProperty('calm');
  const shown = await (await get(`${wizard}/${logoId}/0.png`)).arrayBuffer();
  expect(await readFile(layer)).toEqual(Buffer.from(shown));
  expect((await post(wizard, { ...background, logo: { requestId: id, index: 0 } })).status).toBe(409);
  // The logo chat stays separate from the background chat and is also Low effort.
  expect(await queued(logoId)).toMatchObject({ effort: 'low', aspect: '1:1' });
  expect(await queued(logoId)).not.toHaveProperty('plate');
});

it('renders a busy background once more as a calm-middle edit, then saves it as the game cover under its logo', async () => {
  const { get, post, finish, queued } = await setup();
  const { id: logoId } = await (await post(wizard, { title: 'Lantern Bay', messages: ['a lantern'] })).json();
  await finish(logoId, await logoPng());
  await get(`${wizard}/${logoId}`);
  const { id } = await (
    await post(wizard, { title: 'Lantern Bay', kind: 'background', logo: { requestId: logoId, index: 0 } })
  ).json();

  const busy = await plate('busy');
  await finish(id, busy);
  expect(await (await get(`${wizard}/${id}`)).json()).toMatchObject({ status: 'pending', options: [] });
  const retry = await queued(calmRetryId(id));
  expect(retry).toMatchObject({ plate: true, calm: true, edit: true, effort: 'low' });
  expect((await readFile(retry.refs[0])).equals(busy)).toBe(true);

  // One retry only: its result is kept even if the middle is still busy.
  await finish(calmRetryId(id), busy);
  const ready = await (await get(`${wizard}/${id}`)).json();
  expect(ready).toMatchObject({ status: 'ready', options: [{ index: 0 }] });

  const game = await (
    await post('/api/v1/games', {
      title: 'Lantern Bay',
      repoVisibility: 'private',
      logo: { requestId: logoId, index: 0, background: id },
    })
  ).json();
  const detail = await (await get(`/api/v1/games/${game.id}`)).json();
  expect(detail.coverUrl).toBe(`/api/v1/games/${game.id}/new-game-logo/${id}-background.png`);
  expect(detail.logoUrl).toBe(`/api/v1/games/${game.id}/new-game-logo/${logoId}-0.png`);
  const cover = await get(detail.coverUrl);
  expect(cover.status).toBe(200);
  expect(await sharp(Buffer.from(await cover.arrayBuffer())).metadata()).toMatchObject({ width: 1536, height: 1024 });
  expect((await get(detail.coverUrl, 'stranger')).status).toBe(404);
});

it('tells only the owner of a renamed game which logo it still has, until it takes another', async () => {
  const { deps, app, get, post, finish } = await setup();
  const make = async (input: object, image: Buffer) => {
    const { id } = await (await post(wizard, input)).json();
    await finish(id, image);
    await get(`${wizard}/${id}`);
    return id as string;
  };
  const old = await make({ title: 'Goblin Cellar', vibe: 'Spooky' }, await logoPng());
  const background = await make({ title: 'Goblin Cellar', kind: 'background' }, await plate('calm'));
  const logo = { requestId: old, index: 0, background };
  const { id } = await (
    await post('/api/v1/games', { title: 'Goblin Cellar', repoVisibility: 'private', logo })
  ).json();
  const game = `/api/v1/games/${id}`;
  const change = (json: object) =>
    app.request(game, {
      method: 'PATCH',
      headers: { ...asUser('owner'), 'Content-Type': 'application/json' },
      body: JSON.stringify(json),
    });
  const detail = async (user = 'owner') => (await get(game, user)).json();
  expect(await detail()).not.toHaveProperty('renamedLogo');

  expect((await change({ title: 'Goblin Feast' })).status).toBe(200);
  const renamedLogo = {
    ...{ requestId: old, index: 0, background, url: `${wizard}/${old}/0.png` },
    ...{ title: 'Goblin Cellar', look: { vibe: 'Spooky' } },
  };
  const media = `${game}/new-game-logo`;
  expect(await detail()).toMatchObject({ title: 'Goblin Feast', logoUrl: `${media}/${old}-0.png`, renamedLogo });
  expect((await (await get('/api/v1/games')).json()).games[0]).toMatchObject({ renamedLogo });
  deps.db.update(schema.games).set({ visibility: 'listed' }).where(eq(schema.games.id, id)).run();
  const seen = await get(game, 'stranger');
  expect(await seen.json()).not.toHaveProperty('renamedLogo');
  /* The game went to somebody else, and its maker stayed on as a further owner. */
  const mainOwner = (ownerId: string) =>
    deps.db.update(schema.games).set({ ownerId }).where(eq(schema.games.id, id)).run();
  const maker = { kind: 'user', userId: 'owner', email: 'owner@example.test', capability: 'creator' } as const;
  addFurtherOwner(deps, id, { ...maker, displayName: 'owner', platformRole: 'none' });
  mainOwner('stranger');
  expect(await detail()).toMatchObject({ renamedLogo });
  expect(await detail('stranger')).not.toHaveProperty('renamedLogo');
  mainOwner('owner');

  const fresh = await make({ title: 'Goblin Feast', base: { requestId: old, index: 0 } }, await logoPng());
  expect((await change({ logo: { requestId: fresh, index: 0, background } })).status).toBe(200);
  const changed = await detail();
  expect(changed).toMatchObject({
    logoUrl: `${media}/${fresh}-0.png`,
    coverUrl: `${media}/${background}-background.png`,
  });
  expect(changed).not.toHaveProperty('renamedLogo');
});

it('passes a calm background straight away and refuses one that is not ready as the game cover', async () => {
  const { get, post, finish, queued } = await setup();
  const { id } = await (await post(wizard, { title: 'Lantern Bay', kind: 'background' })).json();
  const save = () =>
    post('/api/v1/games', {
      title: 'Lantern Bay',
      repoVisibility: 'private',
      logo: { requestKey: randomUUID(), background: id },
    });
  expect((await save()).status).toBe(409);
  await finish(id, await plate('calm'));
  expect(await (await get(`${wizard}/${id}`)).json()).toMatchObject({ status: 'ready', options: [{ index: 0 }] });
  await expect(queued(calmRetryId(id))).rejects.toThrow();
  expect((await save()).status).toBe(201);
});

// Kevin, 2026-12-20: "once a horizontal image is generated let's just create a background job to generate the vertical
// variant. so the user doesn't have to approve both".
it('makes the vertical variant of the chosen background in the background and uses both as the loading art', async () => {
  const { get, post, finish, queued } = await setup();
  const { id } = await (await post(wizard, { title: 'Lantern Bay', kind: 'background' })).json();
  const horizontal = await plate('calm');
  await finish(id, horizontal);
  await get(`${wizard}/${id}`);
  const game = await (
    await post('/api/v1/games', {
      title: 'Lantern Bay',
      repoVisibility: 'private',
      logo: { requestKey: randomUUID(), background: id },
    })
  ).json();
  const media = `/api/v1/games/${game.id}/new-game-logo/`;
  const first = await (await get(`/api/v1/games/${game.id}`)).json();
  expect(first.coverUrl).toBe(`${media}${id}-background.png`);
  expect(first.loadingUrls).toBeUndefined();

  // Reading the game starts the job once: an edit of the approved horizontal image, tall, at Low effort.
  const variant = portraitVariantId(id);
  const job = await vi.waitFor(() => queued(variant), { timeout: 10_000 });
  expect(job).toMatchObject({ plate: true, portrait: true, edit: true, aspect: '2:3', effort: 'low' });
  // The edit starts from the stored background, the bytes the game serves (a boolean: a Buffer diff would hang).
  const stored = Buffer.from(await (await get(first.coverUrl)).arrayBuffer());
  expect((await readFile(job.refs[0])).equals(stored)).toBe(true);
  await get(`/api/v1/games/${game.id}`);
  expect((await queued(variant)).expiresAt).toBe(job.expiresAt);

  const tall = await sharp(horizontal).rotate(90).png().toBuffer();
  await finish(variant, tall);
  const detail = await (await get(`/api/v1/games/${game.id}`)).json();
  expect(detail.loadingUrls).toEqual({
    landscape: `${media}${id}-background.png`,
    portrait: `${media}${id}-background-portrait.png`,
  });
  const image = await get(detail.loadingUrls.portrait);
  expect(image.status).toBe(200);
  expect(await sharp(Buffer.from(await image.arrayBuffer())).metadata()).toMatchObject({ width: 1024, height: 1536 });
  expect((await get(detail.loadingUrls.portrait, 'stranger')).status).toBe(404);
});
