import { EMPTY_ASSET_SCOPE, type CommitResult } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

import { CommitUnavailable } from '../src/releases/commit-client.js';
import { decideScene, recordSceneCheck } from '../src/scenes/settings.js';
import { blankScene, writeScene } from '../src/scenes/store.js';
import { forker, offeredWorld } from './forks-offer-fixtures.js';
import { asUser } from './helpers.js';
import { ids, now } from './release-fixtures.js';

const noChoices: CommitResult = {
  ok: true,
  sha: 'd'.repeat(40),
  allowlist: { version: 1, assets: [] },
  dislikes: [],
  decisions: { version: 1, assets: [] },
  scope: EMPTY_ASSET_SCOPE,
};
const crateAllowed: CommitResult = {
  ...noChoices,
  decisions: { version: 1, assets: [{ id: 'crate', state: 'allowed', at: now, decidedBy: forker.userId }] },
};

async function copyWorld() {
  const context = await offeredWorld();
  const { deps, forkId, commit } = context;
  commit.mockResolvedValue(noChoices);
  const scene = (id: string, at: string) =>
    writeScene(deps.db, forkId, {
      doc: blankScene('castle-game', id),
      baseRev: 0,
      author: 'maker',
      source: 'editor',
      label: 'Saved',
      now: new Date(at),
    });
  const saved = (kind: 'preset' | 'fight', label: string, deletedAt: string | null = null, more: object = {}) =>
    deps.db
      .insert(schema.editorSaved)
      .values({
        gameId: forkId,
        kind,
        id: label,
        label,
        body: '{}',
        createdBy: forker.userId,
        updatedAt: now,
        deletedAt,
        ...more,
      })
      .run();
  const leftOut = async () => {
    const response = await context.offer();
    expect(response.status).toBe(201);
    return ((await response.json()) as { leftOut: unknown }).leftOut;
  };
  /** What the original's owner reads before deciding. */
  const shownToOwner = async () => {
    const response = await context.app.request(`/api/v1/games/${ids.game}/forks`, { headers: asUser(ids.user) });
    return ((await response.json()) as { offers: { leftOut: unknown }[] }).offers.map((offer) => offer.leftOut);
  };
  return { ...context, scene, saved, leftOut, shownToOwner };
}
const before = new Date(Date.parse(now) - 60_000).toISOString();
const after = new Date(Date.parse(now) + 60_000).toISOString();

it('names each scene, preset, fight and asset choice the copy changed, to its maker and to the owner', async () => {
  const world = await copyWorld();
  const { deps, forkId } = world;
  world.scene('harbour', after);
  world.scene('crypt', before);
  world.scene('crypt-renamed', before);
  decideScene(deps.db, forkId, 'crypt-renamed', { name: 'Old crypt' });
  world.scene('cellar', before);
  decideScene(deps.db, forkId, 'cellar', { deleted: true });
  world.saved('preset', 'Night');
  world.saved('fight', 'Two bats');
  world.commit.mockImplementation(async (operation) => ('at' in operation ? noChoices : crateAllowed));

  const leftOut = {
    changes: [
      { kind: 'scene', name: 'cellar' },
      { kind: 'scene', name: 'Old crypt' },
      { kind: 'scene', name: 'harbour' },
      { kind: 'fight', name: 'Two bats' },
      { kind: 'preset', name: 'Night' },
      { kind: 'assets' },
    ],
    checked: true,
  };
  expect(await world.leftOut()).toEqual(leftOut);
  expect(await world.shownToOwner()).toEqual([leftOut]);
});

it('names a preset of the original only once it was changed or deleted in the copy', async () => {
  const world = await copyWorld();
  const [copy] = world.deps.db.select().from(schema.games).where(eq(schema.games.id, world.forkId)).all();
  const came = { createdBy: 'original', updatedAt: copy!.createdAt };
  world.saved('preset', 'Night', null, came);
  world.saved('fight', 'Two bats', after, { ...came, updatedAt: after });
  world.saved('preset', 'Calm', null, { ...came, updatedAt: after });

  const changes = [
    { kind: 'fight', name: 'Two bats' },
    { kind: 'preset', name: 'Calm' },
  ];
  expect(await world.leftOut()).toEqual({ changes, checked: true });
});

it('names nothing that came with the game, or that its maker removed again', async () => {
  const world = await copyWorld();
  const { deps, forkId } = world;
  world.scene('crypt', before);
  recordSceneCheck(deps.db, forkId, 'crypt', { rev: 1, fields: {}, refused: null });
  world.scene('try-out', after);
  decideScene(deps.db, forkId, 'try-out', { deleted: true });
  world.saved('preset', 'Night', now);
  // The original's own asset choices came along with its files.
  world.commit.mockResolvedValue(crateAllowed);

  expect(await world.leftOut()).toEqual({ changes: [], checked: true });
});

it.each([
  ['the commit service is away', () => Promise.reject(new CommitUnavailable())],
  ['the choices can’t be read', () => Promise.resolve({ ok: true, sha: 'd'.repeat(40) } as const)],
])('still makes the offer, and says it isn’t checked, when %s', async (_, execute) => {
  const world = await copyWorld();
  world.scene('harbour', after);
  world.commit.mockImplementation(execute);

  const leftOut = { changes: [{ kind: 'scene', name: 'harbour' }], checked: false };
  expect(await world.leftOut()).toEqual(leftOut);
  expect(await world.shownToOwner()).toEqual([leftOut]);
});

it('brings the list up to date when the same change is offered again', async () => {
  const world = await copyWorld();
  expect(await world.leftOut()).toEqual({ changes: [], checked: true });
  world.scene('harbour', after);

  const leftOut = { changes: [{ kind: 'scene', name: 'harbour' }], checked: true };
  expect(await world.leftOut()).toEqual(leftOut);
  expect(await world.shownToOwner()).toEqual([leftOut]);
});

it('says that an offer from before this was recorded isn’t checked', async () => {
  const world = await copyWorld();
  await world.leftOut();
  world.deps.db.update(schema.forkOffers).set({ leftOut: null }).run();

  expect(await world.shownToOwner()).toEqual([{ changes: [], checked: false }]);
});
