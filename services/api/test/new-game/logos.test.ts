import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, realpath, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { LOGO_OPTION_COUNT } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';

import { NullRepoProvisioner } from '../../src/games/repo-provisioner.js';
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
    ['red', 'blue']
      .slice(0, missing === 'empty' ? 0 : 2)
      .map((background, index) => color(background, index === 1 && missing === 'sparse' ? 1 : 102)),
  );
  const directory = join(workspace, '.gm-mock', 'new-game-logos');
  await Promise.all([
    mkdir(directory, { recursive: true }),
    mkdir(join(workspace, '.gm-mock', 'done'), { recursive: true }),
  ]);
  // The broker publishes each option as its own image, `<id>-<index>.png`.
  for (const [index, input] of colors.entries()) {
    const logo = sharp({ create: { width: 128, height: 128, channels: 4, background: '#00000000' } });
    await logo
      .composite([{ input, left: 13, top: 13 }])
      .png()
      .toFile(join(directory, `${id}-${index}.png`));
  }
  await writeFile(
    join(workspace, '.gm-mock', 'done', `${id}.json`),
    JSON.stringify({ ok: true, model: 'codex-cli', cost_usd: 0 }),
  );
}

const wizard = '/api/v1/new-game/logos';
const games = '/api/v1/games';
const generated = { aiGenerated: true, source: 'mock-broker/codex-cli' };

describe('New Game logos', () => {
  it('locks explicit artwork and gives a pending Skip the first generated logo through the game routes', async () => {
    const { deps, app, get, post } = await setup();
    const workspace = (deps.config.newGameLogoWorkspace = join(deps.config.gamesRoot, 'logo-queue'));
    deps.config.assetsRoot = join(deps.config.gamesRoot, 'assets');
    await seedLogoPacks(deps.config.assetsRoot);
    const title = 'Lantern & <Bay>';
    const lookId = 'kenney-colormap';
    const response = await post(wizard, { title, lookId });
    expect(response.status).toBe(202);
    const batch = await response.json();
    expect(batch).toMatchObject({ status: 'pending', options: [] });
    const { id } = batch;
    const row = deps.db.select().from(schema.newGameLogoRequests).where(eq(schema.newGameLogoRequests.id, id)).get()!;
    const queued = JSON.parse(await readFile(join(workspace, '.gm-mock', 'requests', `${id}.json`), 'utf8'));
    expect(queued).toMatchObject({
      kind: 'new-game-logo',
      title,
      direction: { look: expect.stringContaining('Kenney') },
      expiresAt: Date.parse(row.createdAt) + 20 * 60 * 1000,
      refs: expect.arrayContaining([expect.stringContaining('/packs/kenney-mini-dungeon/')]),
      referenceCards: expect.arrayContaining([
        { path: 'packs/kenney-mini-dungeon/collection.card.json', sha256: expect.stringMatching(/^[a-f\d]{64}$/u) },
      ]),
    });
    expect((await get(`${wizard}/${id}`, stranger)).status).toBe(404);
    expect((await get(`${wizard}/${id}/0.png`)).status).toBe(404);

    const create = (index?: number, who = owner) =>
      post(
        games,
        { title, repoVisibility: 'private', logo: { requestId: id, ...(index === undefined ? {} : { index }) } },
        who,
      );
    expect((await create(0, stranger)).status).toBe(404);
    expect((await create(0)).status).toBe(409);
    const skipped = await create();
    expect(skipped.status).toBe(201);
    const skippedGame = await skipped.json();
    expect(await (await get(`${games}/${skippedGame.id}`)).json()).toMatchObject({ logoStatus: 'pending' });

    await finishGeneration(workspace, id);
    const upgraded = await (await get(`${wizard}/${id}`)).json();
    expect(upgraded).toMatchObject({
      status: 'ready',
      // Kevin, 2026-12-20: one logo per chat message.
      options: [{ index: 0, meta: generated }],
    });
    expect((await get(upgraded.options[0].url, stranger)).status).toBe(404);
    const pinned = await create(0);
    expect(pinned.status).toBe(201);
    const pinnedGame = await pinned.json();
    const pinnedDetail = await (await get(`${games}/${pinnedGame.id}`)).json();
    expect(pinnedDetail.logoMeta).toEqual(generated);
    const pinnedLogo = await get(pinnedDetail.logoUrl);
    const selectedOption = await get(upgraded.options[0].url);
    expect(pinnedLogo.status).toBe(200);
    expect(Buffer.from(await pinnedLogo.arrayBuffer())).toEqual(Buffer.from(await selectedOption.arrayBuffer()));

    const skippedDetail = await (await get(`${games}/${skippedGame.id}`)).json();
    expect(skippedDetail.logoMeta).toEqual(generated);
    const firstGenerated = await get(upgraded.options[0].url);
    expect(firstGenerated.status).toBe(200);
    expect(Buffer.from(await (await get(skippedDetail.logoUrl)).arrayBuffer())).toEqual(
      Buffer.from(await firstGenerated.arrayBuffer()),
    );
    expect((await app.request(skippedDetail.logoUrl)).status).toBe(401);
    expect((await get(skippedDetail.logoUrl, stranger)).status).toBe(404);
    expect((await get(skippedDetail.logoUrl.replace('-0.png', '-1.png'))).status).toBe(404);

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

  // Kevin, 2026-12-20: "logos generated via prompt text written or voice + optional image upload", no font choice.
  it("queues the conversation and the creator's image, re-encoded as a bounded PNG, with no font choice", async () => {
    const { deps, post } = await setup();
    const workspace = (deps.config.newGameLogoWorkspace = join(deps.config.gamesRoot, 'logo-queue'));
    const photo = await sharp({ create: { width: 2400, height: 1200, channels: 3, background: 'orange' } })
      .jpeg()
      .withMetadata({ exif: { IFD0: { Copyright: 'creator camera' } } })
      .toBuffer();
    const input = {
      title: 'Lantern Bay',
      vibe: 'cozy',
      requestKey: randomUUID(),
      messages: ['Warm orange', 'Use gold instead'],
      image: { mime: 'image/jpeg', data: photo.toString('base64') },
    };
    const [first, duplicate] = await Promise.all([post(wizard, input), post(wizard, input)]);
    expect([first.status, duplicate.status]).toEqual([202, 202]);
    expect((await first.json()).id).toBe(input.requestKey);
    expect((await duplicate.json()).id).toBe(input.requestKey);
    expect((await post(wizard, input, stranger)).status).toBe(409);
    expect((await post(wizard, { ...input, vibe: 'bright' })).status).toBe(409);
    expect(await readdir(join(workspace, '.gm-mock', 'requests'))).toHaveLength(1);
    const queued = JSON.parse(
      await readFile(join(workspace, '.gm-mock', 'requests', `${input.requestKey}.json`), 'utf8'),
    );
    expect(queued.direction).toEqual({ vibe: 'cozy', messages: input.messages });
    // The broker accepts only this request's upload beside pack art, so the path must be exact.
    const upload = join(await realpath(join(workspace, '.gm-mock', 'uploads')), `${input.requestKey}.png`);
    expect(queued.refs).toEqual([upload]);
    const sent = await sharp(await readFile(upload)).metadata();
    expect(sent).toMatchObject({ format: 'png', width: 1024, height: 512 });
    expect(sent.exif).toBeUndefined();

    const retry = await post(wizard, { ...input, requestKey: randomUUID(), refresh: true });
    expect(retry.status).toBe(202);
    expect((await retry.json()).id).not.toBe(input.requestKey);
    expect(await readdir(join(workspace, '.gm-mock', 'requests'))).toHaveLength(2);
    const fonts = await post(wizard, { title: input.title, fonts: { like: 'fonts/round@v1' } });
    expect(fonts.status).toBe(400);
    const broken = await post(wizard, { title: input.title, image: { mime: 'image/png', data: 'bm90IGFuIGltYWdl' } });
    expect(broken.status).toBe(400);
    expect(await broken.json()).toMatchObject({ error: 'invalid_logo_image' });
    // A refused image still uses one of the hourly requests, so bad uploads cannot be resent for free.
    const statuses = deps.db
      .select()
      .from(schema.newGameLogoRequests)
      .all()
      .map(({ status }) => status);
    expect(statuses.filter((status) => status === 'failed')).toHaveLength(1);
    expect(await readdir(join(workspace, '.gm-mock', 'uploads'))).toHaveLength(2);
    const huge = await post(wizard, { title: input.title, image: { mime: 'image/png', data: 'A'.repeat(15_000_000) } });
    expect(huge.status).toBe(413);
    expect(await readdir(join(workspace, '.gm-mock', 'requests'))).toHaveLength(2);
  });

  it('says logo generation is not set up when the workspace is unset, and lets creation continue', async () => {
    const { get, post } = await setup();
    const title = 'Lantern Bay';
    const batch = await (await post(wizard, { title })).json();
    expect(batch).toMatchObject({ status: 'failed', reason: 'not_configured', options: [] });
    expect(await (await get(`${wizard}/${batch.id}`)).json()).toMatchObject({ reason: 'not_configured' });
    expect((await get(`${wizard}/${batch.id}/0.png`)).status).toBe(404);
    const { id } = await (
      await post(games, { title, repoVisibility: 'private', logo: { requestId: batch.id } })
    ).json();
    const saved = await (await get(`${games}/${id}`)).json();
    expect(saved.logoStatus).toBe('failed');
    expect(saved.logoUrl).toBeUndefined();
    expect(saved.logoMeta).toBeUndefined();
    const generic = await (await post(games, { title, repoVisibility: 'private' })).json();
    const genericDetail = await (await get(`${games}/${generic.id}`)).json();
    expect(genericDetail.logoStatus).toBeUndefined();
    expect(genericDetail.logoUrl).toBeUndefined();
  });

  it('recovers an unpublished reservation without publishing a second job after the broker claims it', async () => {
    const { deps, post } = await setup();
    const workspace = (deps.config.newGameLogoWorkspace = join(deps.config.gamesRoot, 'logo-queue'));
    const input = { title: 'Lantern Bay', requestKey: randomUUID(), messages: ['Use warm orange'] };
    deps.db
      .insert(schema.newGameLogoRequests)
      .values({
        id: input.requestKey,
        ownerId: owner.userId,
        title: input.title,
        status: 'pending',
        createdAt: new Date().toISOString(),
      })
      .run();

    expect((await post(wizard, input)).status).toBe(202);
    const directory = join(workspace, '.gm-mock', 'requests');
    const file = `${input.requestKey}.json`;
    expect(JSON.parse(await readFile(join(directory, file), 'utf8'))).toMatchObject({
      id: input.requestKey,
      direction: { messages: input.messages },
    });
    await rename(join(directory, file), join(directory, `${file}.taken`));
    expect((await post(wizard, input)).status).toBe(202);
    expect(await readdir(directory)).toEqual([`${file}.taken`]);
  });

  it('links only the exact reservation when the wizard loses the logo acknowledgement', async () => {
    const { deps, get, post } = await setup();
    const workspace = (deps.config.newGameLogoWorkspace = join(deps.config.gamesRoot, 'logo-queue'));
    const input = { title: 'Lantern Bay', lookId: 'kenney-colormap' };
    const requestKey = randomUUID();
    const otherKey = randomUUID();
    for (const key of [requestKey, otherKey]) {
      expect((await post(wizard, { ...input, requestKey: key })).status).toBe(202);
      await finishGeneration(workspace, key);
    }
    const create = async (key: string) => {
      const response = await post(games, { title: input.title, repoVisibility: 'private', logo: { requestKey: key } });
      expect(response.status).toBe(201);
      const { id } = await response.json();
      return async () => (await get(`${games}/${id}`)).json();
    };

    const exact = await create(requestKey);
    expect((await exact()).logoUrl).toContain(`${requestKey}-0.png`);

    const lateKey = randomUUID();
    const late = await create(lateKey);
    expect(await late()).toMatchObject({ logoStatus: 'pending' });
    expect((await post(wizard, { ...input, requestKey: lateKey })).status).toBe(202);
    await finishGeneration(workspace, lateKey);
    expect((await late()).logoUrl).toContain(`${lateKey}-0.png`);

    const wrongTitleKey = randomUUID();
    const wrongTitle = await create(wrongTitleKey);
    expect((await post(wizard, { ...input, requestKey: wrongTitleKey, title: 'Another title' })).status).toBe(202);
    await finishGeneration(workspace, wrongTitleKey);
    expect(await wrongTitle()).toMatchObject({ logoStatus: 'failed' });
    expect((await wrongTitle()).logoUrl).toBeUndefined();

    const wrongOwnerKey = randomUUID();
    const wrongOwner = await create(wrongOwnerKey);
    expect((await post(wizard, { ...input, requestKey: wrongOwnerKey }, stranger)).status).toBe(202);
    await finishGeneration(workspace, wrongOwnerKey);
    expect(await wrongOwner()).toMatchObject({ logoStatus: 'failed' });

    const missing = await create(randomUUID());
    expect(await missing()).toMatchObject({ logoStatus: 'pending' });
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 6000);
    try {
      expect(await missing()).toMatchObject({ logoStatus: 'failed' });
      expect((await missing()).logoUrl).toBeUndefined();
    } finally {
      now.mockRestore();
    }
  });

  it.each(['ready', 'failed'] as const)('resolves a %s refinement against the earlier Skip option', async (outcome) => {
    const { deps, get, post } = await setup();
    const workspace = (deps.config.newGameLogoWorkspace = join(deps.config.gamesRoot, 'logo-queue'));
    const title = 'Lantern Bay';
    const fallbackRequestId = randomUUID();
    const requestId = randomUUID();
    expect((await post(wizard, { title, requestKey: fallbackRequestId })).status).toBe(202);
    await finishGeneration(workspace, fallbackRequestId);
    expect(await (await get(`${wizard}/${fallbackRequestId}`)).json()).toMatchObject({ status: 'ready' });
    expect((await post(wizard, { title, requestKey: requestId, messages: ['Try an orange border'] })).status).toBe(202);

    const response = await post(games, { title, repoVisibility: 'private', logo: { requestId, fallbackRequestId } });
    expect(response.status).toBe(201);
    const { id } = await response.json();
    const detail = () => get(`${games}/${id}`).then((result) => result.json());
    expect(await detail()).toMatchObject({ logoStatus: 'pending' });
    await finishGeneration(workspace, requestId, outcome === 'failed' ? 'empty' : undefined);

    const selected = outcome === 'ready' ? requestId : fallbackRequestId;
    const logo = await detail();
    expect(logo.logoUrl).toContain(`${selected}-0.png`);
    const image = await get(logo.logoUrl);
    expect(image.status).toBe(200);
    const option = await get(`${wizard}/${selected}/0.png`);
    expect(Buffer.from(await image.arrayBuffer())).toEqual(Buffer.from(await option.arrayBuffer()));

    const prepare = vi.spyOn(deps.sqlite, 'prepare');
    const list = await (await get(games)).json();
    expect(list.games).toEqual([expect.objectContaining({ id, logoUrl: logo.logoUrl })]);
    expect(prepare.mock.calls.filter(([sql]) => /from\s+"new_game_logo_requests"/iu.test(String(sql)))).toHaveLength(1);
  });

  it('uses the next earlier round when Skip’s primary and first fallback fail', async () => {
    const { app, deps, get, post } = await setup();
    const workspace = (deps.config.newGameLogoWorkspace = join(deps.config.gamesRoot, 'logo-queue'));
    const title = 'Lantern Bay';
    const oldest = randomUUID();
    const middle = randomUUID();
    const requestId = randomUUID();
    for (const requestKey of [oldest, middle, requestId]) {
      expect((await post(wizard, { title, requestKey })).status).toBe(202);
    }

    const response = await post(games, {
      title,
      repoVisibility: 'private',
      logo: { requestId, fallbackRequestIds: [oldest, middle] },
    });
    expect(response.status).toBe(201);
    const { id } = await response.json();
    const detail = () => get(`${games}/${id}`).then((result) => result.json());
    expect(await detail()).toMatchObject({ logoStatus: 'pending' });

    await finishGeneration(workspace, middle);
    await finishGeneration(workspace, requestId, 'empty');
    expect(await detail()).toMatchObject({ logoStatus: 'pending' });
    await finishGeneration(workspace, oldest, 'empty');

    const logoUrl = `${games}/${id}/new-game-logo/${middle}-0.png`;
    expect(await detail()).toMatchObject({ logoUrl, logoMeta: generated });
    const prepare = vi.spyOn(deps.sqlite, 'prepare');
    const list = await (await get(games)).json();
    expect(list.games).toEqual([expect.objectContaining({ id, logoUrl, logoMeta: generated })]);
    expect(prepare.mock.calls.filter(([sql]) => /from\s+"new_game_logo_requests"/iu.test(String(sql)))).toHaveLength(1);
    const picture = await get(logoUrl);
    expect(picture.status).toBe(200);
    // A second visit asks again and downloads nothing, and a kept picture gives nobody else access.
    const etag = picture.headers.get('etag')!;
    const ask = (who: typeof owner, tag: string) =>
      app.request(logoUrl, { headers: { ...asUser(who.userId), 'if-none-match': tag } });
    for (const tag of [etag, `W/${etag}`]) {
      const again = await ask(owner, tag);
      expect([again.status, (await again.arrayBuffer()).byteLength]).toEqual([304, 0]);
    }
    expect((await ask(owner, '"another"')).status).toBe(200);
    expect((await ask(stranger, etag)).status).toBe(404);
  });

  it.each(['already pending', 'matching', 'wrong owner', 'wrong title', 'late'] as const)(
    'resolves only a matching fallback reservation after a failed refinement (%s)',
    async (scenario) => {
      const { deps, get, post } = await setup();
      const workspace = (deps.config.newGameLogoWorkspace = join(deps.config.gamesRoot, 'logo-queue'));
      const title = 'Lantern Bay';
      const fallbackRequestId = randomUUID();
      const requestId = randomUUID();
      expect((await post(wizard, { title, requestKey: requestId, messages: ['Try warmer colors'] })).status).toBe(202);
      await finishGeneration(workspace, requestId, 'empty');
      if (scenario === 'already pending')
        expect((await post(wizard, { title, requestKey: fallbackRequestId })).status).toBe(202);

      const response = await post(games, { title, repoVisibility: 'private', logo: { requestId, fallbackRequestId } });
      expect(response.status).toBe(201);
      const { id } = await response.json();
      const detail = () => get(`${games}/${id}`).then((result) => result.json());
      expect(await detail()).toMatchObject({ logoStatus: 'pending' });

      const fallbackTitle = scenario === 'wrong title' ? 'Another title' : title;
      const fallbackOwner = scenario === 'wrong owner' ? stranger : owner;
      expect((await post(wizard, { title: fallbackTitle, requestKey: fallbackRequestId }, fallbackOwner)).status).toBe(
        202,
      );
      if (scenario === 'late') {
        deps.db
          .update(schema.newGameLogoRequests)
          .set({ createdAt: new Date(Date.now() + 6000).toISOString() })
          .where(eq(schema.newGameLogoRequests.id, fallbackRequestId))
          .run();
      }
      const matches = scenario === 'matching' || scenario === 'already pending';
      if (matches) expect(await detail()).toMatchObject({ logoStatus: 'pending' });
      await finishGeneration(workspace, fallbackRequestId);

      const selected = await detail();
      if (matches) {
        expect(selected.logoUrl).toContain(`${fallbackRequestId}-0.png`);
        expect((await get(selected.logoUrl)).status).toBe(200);
      } else {
        expect(selected).toMatchObject({ logoStatus: 'failed' });
        expect(selected.logoUrl).toBeUndefined();
      }
    },
  );

  it('loads selected logo requests in one query for the Games list', async () => {
    const { deps, get, post } = await setup();
    const workspace = (deps.config.newGameLogoWorkspace = join(deps.config.gamesRoot, 'logo-queue'));
    for (const title of ['Lantern Bay', 'Moonlit Forest']) {
      const { id } = await (await post(wizard, { title })).json();
      await finishGeneration(workspace, id);
      await get(`${wizard}/${id}`);
      expect((await post(games, { title, repoVisibility: 'private', logo: { requestId: id, index: 0 } })).status).toBe(
        201,
      );
    }
    const prepare = vi.spyOn(deps.sqlite, 'prepare');
    const list = await (await get(games)).json();
    expect(list.games).toEqual(
      expect.arrayContaining(
        ['Lantern Bay', 'Moonlit Forest'].map((title) =>
          expect.objectContaining({ title, logoUrl: expect.any(String), logoMeta: generated }),
        ),
      ),
    );
    expect(prepare.mock.calls.filter(([sql]) => /from\s+"new_game_logo_requests"/iu.test(String(sql)))).toHaveLength(1);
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
      options: Array.from({ length: LOGO_OPTION_COUNT }, (_, index) => ({ index, meta: generated })),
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
      options: Array.from({ length: LOGO_OPTION_COUNT }, (_, index) => ({ index, meta: generated })),
    });
  });

  it('reports a pending storage retry and expires the failed generation', async () => {
    const { deps, get, post } = await setup();
    const workspace = (deps.config.newGameLogoWorkspace = join(deps.config.gamesRoot, 'logo-queue'));
    deps.config.assetsRoot = join(deps.config.gamesRoot, 'assets');
    await seedLogoPacks(deps.config.assetsRoot);
    const { id } = await (await post(wizard, { title: 'Storage retry', lookId: 'kenney-colormap' })).json();
    await finishGeneration(workspace, id);
    const put = vi.spyOn(deps.blobStore, 'put').mockRejectedValue(new Error('storage unavailable'));
    expect(await (await get(`${wizard}/${id}`)).json()).toMatchObject({
      status: 'pending',
      options: [],
    });
    put.mockClear();
    deps.db
      .update(schema.newGameLogoRequests)
      .set({ createdAt: new Date(Date.now() - 21 * 60 * 1000).toISOString() })
      .where(eq(schema.newGameLogoRequests.id, id))
      .run();
    expect(await (await get(`${wizard}/${id}`)).json()).toMatchObject({
      status: 'failed',
      options: [],
    });
    expect(put).toHaveBeenCalledTimes(LOGO_OPTION_COUNT);
    put.mockClear();
    expect((await get(`${wizard}/${id}`)).status).toBe(200);
    expect(put).not.toHaveBeenCalled();
  });

  it('offers only the logos that came out, and fails a round with none', async () => {
    const { deps, get, post } = await setup();
    const workspace = (deps.config.newGameLogoWorkspace = join(deps.config.gamesRoot, 'logo-queue'));
    const sparse = (await (await post(wizard, { title: 'Sparse logo' })).json()).id;
    await finishGeneration(workspace, sparse, 'sparse');
    const batch = await (await get(`${wizard}/${sparse}`)).json();
    expect(batch).toMatchObject({ status: 'ready', options: [{ index: 0 }] });
    expect(batch.options).toHaveLength(1); // a speck is never a selectable tile
    const { id } = await (await post(wizard, { title: 'Empty logo' })).json();
    await finishGeneration(workspace, id, 'empty');
    const empty = await (await get(`${wizard}/${id}`)).json();
    expect(empty).toMatchObject({ status: 'failed', reason: 'invalid_image', options: [] });
  });
});
