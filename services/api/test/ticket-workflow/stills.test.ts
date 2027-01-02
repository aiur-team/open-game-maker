import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createStillReader } from '@ogm/builder';
import type { WorkRunner } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { afterEach, expect, it, vi } from 'vitest';

import { asUser, installUsers, makeApp, makeDeps } from '../helpers.js';

const at = '2026-12-21T10:00:00.000Z';
const id = (kind: 'u' | 'g', n: number) => `${kind}_29550000-0000-4000-8000-00000000000${n}`;
const owner = id('u', 1);
const editor = id('u', 2);
const outsider = id('u', 3);
const qa = id('u', 4);
const forest = id('g', 1);
const other = id('g', 2);
const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

type Feed = { stills: { id: string; at: string; lane: string; blobId: string }[]; pending: number };

// Two private games of different owners share one repository: ticket 12 is Forest's and 13 is the other game's.
async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'api-stills-'));
  dirs.push(dir);
  const deps = makeDeps();
  deps.config.aiurEnabled = false;
  installUsers(
    deps,
    [owner, editor, outsider, qa].map((userId) => ({
      kind: 'user' as const,
      userId,
      platformRole: userId === qa ? ('qa' as const) : ('none' as const),
      capability: 'creator' as const,
      email: `${userId}@example.test`,
    })),
  );
  for (const [game, ownerId, slug] of [
    [forest, owner, 'forest'],
    [other, outsider, 'other'],
  ] as const)
    deps.db
      .insert(schema.games)
      .values({
        id: game,
        ownerId,
        title: slug,
        slug,
        githubOwner: 'fixture',
        githubRepo: 'shared',
        visibility: 'private',
        repoVisibility: 'private',
        createdAt: at,
      })
      .run();
  // An account may only be given access once it exists; `installUsers` signs it in, this row is the account.
  deps.db
    .insert(schema.user)
    .values({
      id: editor,
      email: `${editor}@example.test`,
      name: 'Editor',
      emailVerified: true,
      createdAt: new Date(at),
      updatedAt: new Date(at),
    })
    .onConflictDoNothing()
    .run();
  deps.db
    .insert(schema.gameAccess)
    .values({ gameId: forest, email: `${editor}@example.test`, access: 'edit', updatedBy: owner, updatedAt: at })
    .run();
  const row = (ticket: string, slug: string) => ({
    ticket,
    title: slug,
    labels: [`game:${slug}`],
    closedAt: null,
    updatedAt: at,
    outcome: null,
    url: '',
  });
  deps.registry.trackerTickets = async (_repo, state) => ({
    stale: false,
    tickets: state === 'open' ? [row('12', 'forest'), row('13', 'other')] : [],
  });
  deps.registry.trackerTicket = async () => null;
  const reader = createStillReader(dir);
  const facts = { state: 'in_progress', blocked: false, held: false, pr: null };
  const runner = {
    read: vi.fn(async () => facts),
    stills: vi.fn(reader.stills),
    stillImage: vi.fn(reader.stillImage),
  };
  deps.registry.workRunner = runner as unknown as WorkRunner;
  const { app } = await makeApp(deps);

  const save = async (ticket: string, name: string, capturedAt: string, lane: string, red = 200) => {
    const folder = join(dir, `core-${ticket}`);
    mkdirSync(join(folder, 'stills'), { recursive: true });
    writeFileSync(join(folder, 'prepare.log'), `workspace=/home/w/fixture/shared/${ticket}\n`);
    const image = sharp({ create: { width: 32, height: 20, channels: 3, background: { r: red, g: 80, b: 40 } } });
    const bytes = await image
      .withExif({ IFD0: { ImageDescription: 'PRIVATE /home/planted' } })
      .png()
      .toBuffer();
    writeFileSync(join(folder, 'stills', `${name}.png`), bytes);
    writeFileSync(join(folder, 'stills', `${name}.json`), JSON.stringify({ capturedAt, lane }));
  };
  const as = (user: string) => ({ headers: { ...asUser(user), cookie: 'session=test' } });
  const stills = (user: string, ticket = '12', game = forest, query = '') =>
    app.request(`/api/v1/games/${game}/tickets/${ticket}/stills${query}`, as(user));
  const thumbnail = async (user: string) =>
    app.request(`/api/v1/games/${forest}/tickets/12/detail?taskThumbnail=1`, as(user));
  const blob = (user: string, blobId: string) => app.request(`/blobs/sha256/${blobId.slice(7)}`, as(user));
  return { deps, dir, runner, save, stills, blob, thumbnail };
}

it('lists a ticket’s stills newest first with the worker’s capture time and lane', async () => {
  const { save, stills, blob, runner } = await setup();
  await save('12', 'road', '2026-12-21T08:00:00Z', 'Road layout');
  await save('12', 'trees', '2026-12-21T09:00:00Z', 'Tree clusters', 90);
  const response = await stills(owner);
  expect(response.status, await response.clone().text()).toBe(200);
  const feed = (await response.json()) as Feed;
  expect(feed).toEqual({
    pending: 0,
    stills: [
      { id: 'core-12.trees', at: '2026-12-21T09:00:00.000Z', lane: 'Tree clusters', blobId: expect.any(String) },
      { id: 'core-12.road', at: '2026-12-21T08:00:00.000Z', lane: 'Road layout', blobId: expect.any(String) },
    ],
  });
  const image = await blob(owner, feed.stills[0]!.blobId);
  expect(image.status).toBe(200);
  const bytes = Buffer.from(await image.arrayBuffer());
  // Re-encoded: the file's own metadata never leaves the host.
  expect((await sharp(bytes).metadata()).format).toBe('webp');
  expect((await sharp(bytes).metadata()).exif).toBeUndefined();
  // A second read reuses the copies, and Activity reads the same feed.
  expect(await (await stills(owner, '12', forest, '?activity=1')).json()).toEqual(feed);
  expect(runner.stillImage).toHaveBeenCalledTimes(2);
});

it('shows a private game’s stills to its editors only, by feed and by picture', async () => {
  const { deps, save, stills, blob, runner } = await setup();
  await save('12', 'road', '2026-12-21T08:00:00Z', 'Road layout');
  for (const user of [outsider, qa]) {
    const denied = await stills(user);
    expect([403, 404]).toContain(denied.status);
    expect(await denied.text()).not.toContain('Road');
  }
  expect(runner.stills).not.toHaveBeenCalled();
  const { blobId } = ((await (await stills(editor)).json()) as Feed).stills[0]!;
  expect((await blob(editor, blobId)).status).toBe(200);
  // Knowing the picture's address is not enough, and access that ends takes the pictures with it.
  expect((await blob(outsider, blobId)).status).toBe(404);
  deps.db.delete(schema.gameAccess).run();
  expect((await stills(editor)).status).toBe(404);
  expect((await blob(editor, blobId)).status).toBe(404);
});

it('never serves another game’s ticket through a game the viewer can edit', async () => {
  const { save, stills, runner } = await setup();
  await save('13', 'secret', '2026-12-21T08:00:00Z', 'Other game');
  expect((await stills(owner, '13')).status).toBe(404);
  expect((await stills(owner, '13', other)).status).toBe(404);
  expect(runner.stills).not.toHaveBeenCalled();
  expect(((await (await stills(outsider, '13', other)).json()) as Feed).stills).toHaveLength(1);
});

it('tells no stills from stills that could not be read', async () => {
  const { deps, dir, save, stills, runner } = await setup();
  expect(await (await stills(owner)).json()).toEqual({ stills: [], pending: 0 });
  runner.stills.mockRejectedValueOnce(new Error('disk'));
  expect((await stills(owner)).status).toBe(503);
  await save('12', 'bad', '2026-12-21T08:00:00Z', 'Road layout');
  writeFileSync(join(dir, 'core-12', 'stills', 'bad.png'), 'not an image');
  expect((await stills(owner)).status).toBe(503);
  // One unreadable still never hides a good one.
  await save('12', 'good', '2026-12-21T09:00:00Z', 'Road layout');
  expect(((await (await stills(owner)).json()) as Feed).stills.map(({ id }) => id)).toEqual(['core-12.good']);
  // A runner that keeps no stills answers an empty feed, not an error.
  deps.registry.workRunner = {} as WorkRunner;
  expect(await (await stills(owner)).json()).toEqual({ stills: [], pending: 0 });
});

it('shows a list the newest still of a task its own workers build, and its copy alone', async () => {
  const { save, thumbnail, blob, runner } = await setup();
  expect(await (await thumbnail(owner)).json()).toMatchObject({ running: true, media: [], mediaPending: 0 });
  await save('12', 'road', '2026-12-21T08:00:00Z', 'Road layout');
  await save('12', 'trees', '2026-12-21T09:00:00Z', 'Tree clusters', 90);
  const response = await thumbnail(owner);
  expect(response.status, await response.clone().text()).toBe(200);
  const { media } = (await response.json()) as { media: { id: string; blobId: string; from?: string }[] };
  expect(media.map(({ id, from }) => [id, from])).toEqual([['core-12.trees', undefined]]);
  expect(runner.stillImage).toHaveBeenCalledTimes(1);
  expect((await blob(owner, media[0]!.blobId)).status).toBe(200);
  expect((await blob(outsider, media[0]!.blobId)).status).toBe(404);
  /* A read that failed is asked for again, and costs the task nothing but its picture. */
  runner.stills.mockRejectedValueOnce(new Error('disk'));
  expect(await (await thumbnail(owner)).json()).toMatchObject({ media: [], mediaFailed: true });
  expect((await thumbnail(outsider)).status).toBeGreaterThanOrEqual(403);
});

it('looks for the stills of a game in its own repository where its tickets are filed', async () => {
  const { deps, save, thumbnail, runner } = await setup();
  deps.config.instanceRepo = { owner: 'fixture', name: 'shared' };
  deps.db.update(schema.games).set({ githubRepo: 'forest', githubPath: '' }).where(eq(schema.games.id, forest)).run();
  await save('12', 'road', '2026-12-21T08:00:00Z', 'Road layout');
  expect(await (await thumbnail(owner)).json()).toMatchObject({ media: [{ id: 'core-12.road' }] });
  expect(runner.stills).toHaveBeenCalledWith({ repo: 'fixture/shared', issue: 12 });
});
