import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { DesignDoc, Patch } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { expect, it } from 'vitest';

import { createMergePlan, landMergePlan, previewMergePlan, rollbackMergePlan } from '../src/branches/merge.js';
import { stillMerged } from '../src/branches/patches.js';
import { createBranch } from '../src/branches/service.js';
import { FsBaseDocSource } from '../src/design/base-doc.js';
import { acquireLease } from '../src/design/lease.js';
import { snapshotAt } from '../src/design/snapshot.js';
import { appendBuildSwitch, appendTransaction, ensureMainBranch, resolveBranch } from '../src/design/store.js';
import { asUser, installUsers, makeApp, makeDeps } from './helpers.js';

const owner = 'u_01K8Z6Y7X8P9Q0R1S2T3V4W5X7';
const gameId = 'g_01K8Z6Y7X8P9Q0R1S2T3V4W5X9';
const [first, second] = ['build_01K8Z6Y7X8P9Q0R1S2T3V4W5XA', 'build_01K8Z6Y7X8P9Q0R1S2T3V4W5XB'];
const id = 'e_01K8Z6Y7X8P9Q0R1S2T3V4W5XB';
const door = (hp: number, more: object = {}) => ({
  ...{ id, prefab: 'door', level: 'level_1', origin: 'creator' },
  props: { hp, ...more },
});
const design = (hp: number, more: object = {}) =>
  ({ schemaVersion: 1, globals: {}, entities: { [id]: door(hp, more) } }) as unknown as DesignDoc;
const manifest = {
  ...{ id: 'fixture', sdk: '^1.0.0', title: 'Fixture', inputs: { actions: {} }, view: 'topdown', dimension: '2d' },
  presentation: { orientation: 'any', minLogical: { w: 320, h: 180 }, fit: 'responsive' },
  ...{ capabilities: [], palette: { categories: [], items: [] }, tools: [], gizmos: {}, saves: false, controls: [] },
  overrides: { aliases: {}, retired: [] },
};
const at = (...path: string[]) => ['entities', id, ...path];
const set = (path: string[], value: unknown): Patch => ({ op: 'replace', path, value });

/** Main after a merge that set the door's `hp` from 1 to 2 and gave it a `label`. */
async function merged(
  before = design(1),
  changes: Patch[] = [set(at('props', 'hp'), 2), { op: 'add', path: at('props', 'label'), value: 'Gate' }],
  after = design(2, { label: 'Gate' }),
) {
  const deps = makeDeps();
  installUsers(deps, [
    { kind: 'user', userId: owner, email: 'o@example.test', platformRole: 'none', capability: 'creator' },
  ]);
  const { db, sqlite } = deps;
  const createdAt = '2026-11-01T20:30:00.000Z';
  const game = { id: gameId, ownerId: owner, title: 'Fixture', visibility: 'private' as const, createdAt };
  db.insert(schema.games)
    .values({ ...game, repoVisibility: 'private' })
    .run();
  const build = async (id: string, doc: DesignDoc) => {
    const root = join(deps.config.gamesRoot, gameId, id);
    await mkdir(join(root, 'design'), { recursive: true });
    await writeFile(join(root, 'design', 'design.json'), JSON.stringify(doc));
    await writeFile(join(root, 'manifest.json'), JSON.stringify(manifest));
  };
  await build(first, before);
  const source = new FsBaseDocSource(deps.config.gamesRoot);
  const main = ensureMainBranch(sqlite, gameId);
  sqlite.prepare('UPDATE branches SET latest_build_id = ? WHERE id = ?').run(first, main.id);
  const version = createBranch(sqlite, { gameId, name: 'forest', userId: owner });
  const row = (branchId: string, patches: Patch[], baseBuildId = first) => ({
    ...{ gameId, branchId, baseRev: resolveBranch(sqlite, gameId, branchId).headRev, leaseToken: 0, actor: owner },
    ...{ kind: 'system' as const, label: 'x', baseBuildId, commands: [], patches, inverse: [] },
  });
  const change = (...patches: Patch[]) =>
    appendTransaction(sqlite, row(main.id, patches, resolveBranch(sqlite, gameId, main.id).latestBuildId!));
  appendTransaction(sqlite, row(version.id, changes));
  const lease = () => ({
    ...{ actor: owner, sessionId: 's' },
    token: acquireLease(sqlite, { gameId, branchId: main.id, userId: owner, sessionId: 's' }).token,
  });
  const pair = { gameId, sourceBranchId: version.id, targetBranchId: main.id };
  const { id: planId } = await createMergePlan(sqlite, source, pair);
  await previewMergePlan(sqlite, source, gameId, planId);
  await landMergePlan(sqlite, source, gameId, planId, lease());
  const head = async () => (await snapshotAt(sqlite, source, main.id)).doc;
  expect(await head()).toEqual(after);
  const undo = () => rollbackMergePlan(sqlite, source, gameId, planId, lease());
  const switchTo = async (doc: DesignDoc) => {
    await build(second, doc);
    appendBuildSwitch(
      sqlite,
      {
        ...row(main.id, [], second),
        commands: [{ op: 'invoke', command: 'build.switch', args: { from: first, to: second } }],
      },
      second,
    );
  };
  return { deps, main, planId, change, lease, head, undo, switchTo };
}

it('undoes a merge that nobody changed since, with nothing to name', async () => {
  const { head, undo } = await merged();
  expect((await undo()).kept).toEqual([]);
  expect(await head()).toEqual(design(1));
});

it('leaves a thing that was deleted since the merge, and the design stays readable', async () => {
  const { change, head, undo } = await merged();
  change({ op: 'remove', path: at() });
  expect((await undo()).kept.sort()).toEqual([`${id} hp`, `${id} label`]);
  expect((await head()).entities).toEqual({});
  change({ op: 'add', path: at(), value: door(5) });
  expect(await head()).toEqual(design(5));
});

it('keeps a value that was changed since and names it, and undoes the rest', async () => {
  const { deps, main, planId, change, lease, head } = await merged();
  change(set(at('props', 'hp'), 3));
  const { app } = await makeApp(deps);
  const { sessionId, token } = lease();
  const response = await app.request(`/api/v1/games/${gameId}/branches/${main.id}/merges/${planId}/rollback`, {
    ...{ method: 'POST', body: JSON.stringify({ sessionId, token }) },
    headers: { ...asUser(owner), 'content-type': 'application/json' },
  });
  expect([response.status, await response.json()]).toEqual([200, { rev: 3, kept: ['door hp'] }]);
  expect(await head()).toEqual(design(3));
});

it.each([
  ['has what was merged', design(2, { label: 'Gate' }), [], design(1)],
  ['has another value', design(4, { label: 'Gate' }), ['door hp'], design(4)],
  ['has lost the thing', { ...design(1), entities: {} }, [`${id} hp`, `${id} label`], { ...design(1), entities: {} }],
])('undoes a merge after a newer build of Main that %s', async (_name, built, kept, after) => {
  const { change, head, undo, switchTo } = await merged();
  await switchTo(built);
  expect(await head()).toEqual(built);
  expect((await undo()).kept.sort()).toEqual(kept);
  expect(await head()).toEqual(after);
  change({ op: 'add', path: ['globals', 'wind'], value: 1 });
  expect((await head()).globals).toEqual({ wind: 1 });
});

it('saves nothing when Main moves while it looks', async () => {
  const { change, head, undo } = await merged();
  const undoing = undo();
  change(set(at('props', 'hp'), 3));
  await expect(undoing).rejects.toMatchObject({ name: 'TargetMoved' });
  expect(await head()).toEqual(design(3, { label: 'Gate' }));
  expect((await undo()).kept).toEqual(['door hp']);
});

it('brings back what the merge deleted, unless it is there again', () => {
  const landed = {
    patches: [{ op: 'remove' as const, path: at() }],
    inverse: [{ op: 'add' as const, path: at(), value: door(1) }],
  };
  const empty = { ...design(1), entities: {} };
  expect(stillMerged(empty, landed)).toEqual({ patches: landed.inverse, kept: [] });
  expect(stillMerged(design(7), landed)).toEqual({ patches: [], kept: ['door'] });
});

it('refuses an undo that is too big for one change, and the design stays readable', async () => {
  const ids = ['B', 'C', 'D'].map((end) => `e_01K8Z6Y7X8P9Q0R1S2T3V4W5X${end}`);
  const things = ids.map((each) => [each, { ...door(1, { text: 'x'.repeat(100 * 1024) }), id: each }]);
  const empty = { ...design(1), entities: {} };
  const before = { ...design(1), entities: Object.fromEntries(things) } as DesignDoc;
  const removed = ids.map((each) => ({ op: 'remove' as const, path: ['entities', each] }));
  const { deps, main, planId, lease, head } = await merged(before, removed, empty);
  const { app } = await makeApp(deps);
  const { sessionId, token } = lease();
  const response = await app.request(`/api/v1/games/${gameId}/branches/${main.id}/merges/${planId}/rollback`, {
    ...{ method: 'POST', body: JSON.stringify({ sessionId, token }) },
    headers: { ...asUser(owner), 'content-type': 'application/json' },
  });
  expect(response.status).toBe(413);
  expect(await head()).toEqual(empty);
});

it('undoes a merge that replaced a thing and then changed a part of it', () => {
  const landed = {
    patches: [set(at(), door(2, { label: 'Gate' })), { op: 'remove' as const, path: at('props', 'label') }],
    inverse: [{ op: 'add' as const, path: at('props', 'label'), value: 'Gate' }, set(at(), door(1))],
  };
  expect(stillMerged(design(2), landed)).toEqual({ patches: landed.inverse, kept: [] });
  expect(stillMerged(design(3), landed)).toEqual({ patches: [], kept: ['door'] });
});

it('leaves everything inside a thing alone that changed after the merge', async () => {
  const replaced = [set(at(), door(2, { label: 'Gate' })), { op: 'remove' as const, path: at('props', 'label') }];
  const { change, undo, head } = await merged(design(1, { label: 'Old' }), replaced, design(2));
  change(set(at('props', 'hp'), 3));
  expect((await undo()).kept).toEqual(['door']);
  expect(await head()).toEqual(design(3));
});
