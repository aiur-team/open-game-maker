import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { CommitOp, CommitResult, SceneDoc } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { afterEach, expect, it, vi } from 'vitest';

import { ensureMainBranch } from '../src/design/store.js';
import { editorCommitter } from '../src/editor-commits/worker.js';
import { blankScene, writeScene } from '../src/scenes/store.js';
import { ids } from './budget/fixture.js';
import { asUser, makeApp } from './helpers.js';
import { checkout, cleanupSceneRoots, GROUND, setup } from './scenes-fixture.js';

afterEach(cleanupSceneRoots);

type Head = { rev: number; doc: SceneDoc };
type SaveOp = Extract<CommitOp, { kind: 'save_editor_files' }>;
type Refusal = { error: string; details?: { rev: number } };

async function studio(root = checkout().root) {
  const deps = setup(root);
  deps.db.update(schema.games).set({ githubOwner: 'instance', githubRepo: 'games' }).run();
  const { app } = await makeApp(deps);
  async function call<T = unknown>(method: string, path: string, body?: unknown) {
    const response = await app.request(`/api/v1/games/${ids.game}/editor${path}`, {
      method,
      headers: { ...asUser(ids.creator), 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: (await response.json()) as T };
  }
  const execute = vi.fn(async (op: CommitOp): Promise<CommitResult> => ({ ok: true, sha: `sha of ${op.kind}` }));
  const tell = vi.fn<(text: string) => Promise<boolean>>(async () => true);
  let clock = Date.now();
  const tick = editorCommitter(deps, { commit: { execute }, now: () => clock, tell });
  return {
    deps,
    call,
    execute,
    tell,
    tick,
    async later(minutes: number) {
      clock += minutes * 60_000;
      await tick();
    },
    waiting: () => deps.db.select().from(schema.uncommittedSaves).all(),
    committed: () => execute.mock.calls.map(([op]) => op as SaveOp),
    open: async (scene = 'goblin-cave') => (await call<Head>('GET', `/scenes/${scene}`)).body,
    /** Saves the scene as one tab has it, with one cell changed. */
    paint({ rev, doc }: Head, cell: string, facing: 'N' | 'E', more: object = {}) {
      const next = structuredClone(doc);
      next.layers.floor!.tiles![cell] = { asset: GROUND, facing };
      return call<Head & Refusal>('POST', '/scenes/goblin-cave/revisions', { baseRev: rev, doc: next, ...more });
    },
  };
}
const refused = (detail: string): CommitResult => ({
  ok: false,
  verdict: { allowed: false, reasons: [{ code: 'pii', detail }] },
});

it('commits a saved scene with its history and settings, and no name of who saved it', async () => {
  const { call, open, paint, tick, committed, execute, waiting } = await studio();
  expect((await paint(await open(), '2,2', 'E')).status).toBe(200);
  await call('PATCH', '/scenes/goblin-cave', { name: 'Old cave', inPool: true });
  await tick();
  expect(committed()).toHaveLength(1);
  const { files, removed, gameId } = committed()[0]!;
  expect([gameId, removed]).toEqual([ids.game, []]);
  expect(files.map(({ path }) => path)).toEqual([
    'scenes/goblin-cave.scene.json',
    'scenes/goblin-cave.revs.jsonl',
    'scenes/goblin-cave.settings.json',
  ]);
  const [head, log, settings] = files.map(({ content }) => content);
  expect(JSON.parse(head!)).toEqual(await open().then(({ rev, doc }) => ({ rev, doc })));
  const revisions = log!.trimEnd().split('\n');
  expect(revisions.map((line) => (JSON.parse(line) as { author: string }).author)).toEqual(['agent:1208', 'creator']);
  expect(JSON.parse(settings!)).toEqual({ name: 'Old cave', fields: {}, inPool: true });
  expect(JSON.stringify(files)).not.toMatch(/kevin/iu);

  expect(waiting()).toEqual([]);
  await tick();
  expect(execute).toHaveBeenCalledOnce();
});

it('leaves what an agent did to its pull request, also when a creator saves something else', async () => {
  const { deps, call, open, paint, tick, committed, waiting } = await studio();
  const push = (doc: SceneDoc, baseRev: number) => {
    const write = { author: 'agent:1300', source: 'cli', label: 'Draft', now: new Date() } as const;
    expect(writeScene(deps.db, ids.game, { doc, baseRev, ...write })).toMatchObject({ ok: true });
  };
  const mine = (await paint(await open(), '2,2', 'E')).body;
  const theirs = structuredClone(mine.doc);
  theirs.layers.floor!.tiles!['3,3'] = { asset: GROUND, facing: 'N' };
  push(theirs, mine.rev);
  push({ ...blankScene('dusk-helm', 'harbour'), bounds: { width: 4, height: 4 } }, 0);
  expect(waiting().map(({ id }) => id)).toEqual(['goblin-cave']);
  await call('PATCH', '/scenes/harbour', { name: 'Harbour' });
  await tick();

  const files = new Map(committed().flatMap((op) => op.files.map(({ path, content }) => [path, content])));
  expect(JSON.parse(files.get('scenes/goblin-cave.scene.json')!)).toEqual({ rev: mine.rev, doc: mine.doc });
  expect(files.get('scenes/goblin-cave.revs.jsonl')!.trimEnd().split('\n')).toHaveLength(mine.rev);
  expect([...files.keys()].filter((path) => path.includes('harbour'))).toEqual(['scenes/harbour.settings.json']);

  /* The creator goes on from the agent's work, so it is theirs now. */
  await paint(await open(), '1,2', 'E');
  await tick();
  const head = committed()
    .at(-1)!
    .files.find(({ path }) => path.endsWith('.scene.json'))!;
  expect((JSON.parse(head.content) as Head).doc.layers.floor!.tiles).toHaveProperty('3,3');
});

it('commits a fight and a preset, and takes them and a scene away when they are deleted', async () => {
  const { call, open, tick, committed } = await studio();
  await open();
  const layout = [{ id: 'a1', enemy: 'spear', position: [3, 0, 2] }];
  const fight = (await call<{ id: string }>('POST', '/saved/fight', { label: 'Spears', body: layout })).body;
  const calm = { list: 'arena/settings', label: 'Calm', body: { values: { hearts: 7 } } };
  const preset = (await call<{ id: string }>('POST', '/saved/preset', calm)).body;
  await tick();
  const contents = Object.fromEntries(committed()[0]!.files.map(({ path, content }) => [path, JSON.parse(content)]));
  const paths = [`editor/fights/${fight.id}.json`, `editor/presets/${preset.id}.json`];
  expect(contents).toEqual({ [paths[0]!]: { label: 'Spears', body: layout }, [paths[1]!]: calm });

  await call('PATCH', `/saved/fight/${fight.id}`, { deleted: true });
  await call('PATCH', `/saved/preset/${preset.id}`, { deleted: true });
  await call('PATCH', '/scenes/goblin-cave', { deleted: true });
  await tick();
  const { files, removed } = committed()[1]!;
  const cave = ['scene.json', 'revs.jsonl', 'settings.json'].map((name) => `scenes/goblin-cave.${name}`);
  expect([files, removed.sort()]).toEqual([[], [...paths, ...cave].sort()]);
});

it('answers a save at once while commits fail, tells the operator after an hour, and commits it in the end', async () => {
  const { open, paint, execute, later, tell, tick, waiting } = await studio();
  execute.mockRejectedValue(new Error('commit service unavailable'));
  expect((await paint(await open(), '2,2', 'E')).status).toBe(200);
  expect((await open()).doc.layers.floor!.tiles!['2,2']).toMatchObject({ facing: 'E' });
  await tick();
  await later(59);
  expect(tell).not.toHaveBeenCalled();
  await later(2);
  expect(tell).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('commit service unavailable'));
  await later(30);
  expect(tell).toHaveBeenCalledOnce();

  execute.mockResolvedValue({ ok: true, sha: 'sha' });
  await later(10);
  expect(waiting()).toEqual([]);
});

it('keeps a save that came in while the one before it was committed', async () => {
  const { open, paint, execute, tick, waiting, committed } = await studio();
  await paint(await open(), '2,2', 'E');
  execute.mockImplementationOnce(async () => {
    await paint(await open(), '3,3', 'E');
    return { ok: true, sha: 'sha' };
  });
  await tick();
  expect(waiting()).toHaveLength(1);
  await tick();
  expect(waiting()).toEqual([]);
  expect(committed()[1]!.files[0]!.content).toContain('"3,3"');
});

it('commits the others when one is refused', async () => {
  const { call, tick, execute, waiting } = await studio();
  const calm = { list: 'arena/settings', body: { values: {} } };
  const bad = (await call<{ id: string }>('POST', '/saved/preset', { ...calm, label: 'Bad' })).body;
  await call('POST', '/saved/preset', { ...calm, label: 'Good' });
  execute.mockImplementation(async (op) =>
    JSON.stringify(op).includes('Bad') ? refused('personal information') : { ok: true, sha: 'sha' },
  );
  await tick();
  expect(waiting()).toEqual([expect.objectContaining({ kind: 'preset', id: bad.id })]);
});

it('keeps a draft a draft where only the files of the game are, as in a copy', async () => {
  const { root, game } = checkout();
  const settings = { name: 'Try-out', fields: { chance: 3 }, inPool: false };
  writeFileSync(join(game, 'scenes', 'goblin-cave.settings.json'), JSON.stringify(settings));
  const { call, open, waiting } = await studio(root);
  const listed = async () => (await call<{ scenes: object[] }>('GET', '/scenes')).body.scenes;
  expect(await listed()).toEqual([expect.objectContaining(settings)]);
  await open();
  expect(await listed()).toEqual([expect.objectContaining(settings)]);
  /* Opening it is no change of its own: nothing to commit, and nothing an offer would leave out. */
  expect(waiting()).toEqual([]);
  expect(await call('PATCH', '/scenes/goblin-cave', { inPool: true })).toMatchObject({
    body: { ...settings, inPool: true },
  });
});

it('keeps both when two tabs save different pieces, and never replaces the earlier one unseen', async () => {
  const { open, paint, call } = await studio();
  const [one, two] = [await open(), await open()];
  await paint(one, '2,2', 'E');
  expect((await paint(two, '3,3', 'E')).status).toBe(200);
  const both = await open();
  expect(Object.keys(both.doc.layers.floor!.tiles!)).toEqual(expect.arrayContaining(['2,2', '3,3']));

  await paint(both, '1,0', 'E');
  const late = await paint(both, '1,0', 'N');
  expect(late).toMatchObject({ status: 409, body: { error: 'scene_changed', details: { rev: both.rev + 1 } } });
  expect((await open()).doc.layers.floor!.tiles!['1,0']).toMatchObject({ facing: 'E' });

  expect((await paint(both, '1,0', 'N', { replaces: late.body.details!.rev })).status).toBe(200);
  expect((await open()).doc.layers.floor!.tiles!['1,0']).toMatchObject({ facing: 'N' });
  const { revisions } = (await call<{ revisions: { rev: number }[] }>('GET', '/scenes/goblin-cave/history')).body;
  expect(revisions.map(({ rev }) => rev)).toContain(both.rev + 1);
});

it('puts together two changes of a scene’s settings, and never replaces one unseen', async () => {
  const { call, open } = await studio();
  await open();
  const decide = (change: object) => call('PATCH', '/scenes/goblin-cave', change);
  const seen = { fields: { chance: 60, rooms: 2 }, inPool: true };
  await decide({ fields: seen.fields });
  await decide({ seen, fields: { chance: 20, rooms: 2 } });
  expect(await decide({ seen, fields: { chance: 60, rooms: 5 }, inPool: false })).toMatchObject({
    status: 200,
    body: { fields: { chance: 20, rooms: 5 }, inPool: false },
  });
  expect(await decide({ seen, fields: { chance: 70, rooms: 2 } })).toMatchObject({
    status: 409,
    body: { error: 'scene_settings_changed' },
  });
  const now = { fields: { chance: 20, rooms: 5 }, inPool: false };
  expect(await decide({ seen: now, fields: { chance: 70, rooms: 5 } })).toMatchObject({ status: 200 });
});

it('never replaces a preset that somebody else saved unseen', async () => {
  const { call } = await studio();
  type Entry = { id: string; updatedAt: string };
  const calm = { list: 'arena/settings', label: 'Calm', body: { values: { hearts: 7 } } };
  const { id, updatedAt } = (await call<Entry>('POST', '/saved/preset', calm)).body;
  const save = (hearts: number, seen: string) =>
    call<Entry>('PATCH', `/saved/preset/${id}`, { body: { values: { hearts } }, seen });
  await new Promise((resolve) => setTimeout(resolve, 5));
  const first = await save(8, updatedAt);
  expect(first.status).toBe(200);
  expect(await save(9, updatedAt)).toMatchObject({ status: 409, body: { error: 'saved_changed' } });
  expect((await save(9, first.body.updatedAt)).status).toBe(200);
});

/** Releases the main version as a build made at `builtAt`. */
function release({ db, sqlite }: ReturnType<typeof setup>, seq: number, builtAt: string) {
  const main = ensureMainBranch(sqlite, ids.game);
  const [id, hash] = [`build-r${seq}`, 'a'.repeat(64)];
  const common = { gameId: ids.game, branchId: main.id, createdAt: builtAt };
  db.insert(schema.builds)
    .values({
      ...{ ...common, id, gitSha: 'b'.repeat(40), manifestHash: hash, artifactHash: hash, artifactPath: `/a/${id}` },
      ...{
        sdkVersion: '1.0.0',
        saveSchemaVersion: 1,
        achievementCatalogHash: hash,
        status: 'tested' as const,
        artifact: 'present' as const,
      },
    })
    .run();
  db.insert(schema.overrideSnapshots)
    .values({
      ...{ ...common, id: `snap-r${seq}`, buildId: id, headRev: 0, sha256: String(seq).repeat(64) },
      ...{ entriesJson: '[]', entityOpsJson: '[]' },
    })
    .run();
  db.insert(schema.releases)
    .values({
      ...{ id: `rel-r${seq}`, gameId: ids.game, seq, version: `9.${seq}.0`, buildId: id, snapshotId: `snap-r${seq}` },
      ...{ gitTag: `gm/r${seq}`, kind: 'publish' as const, changelogJson: '{}', publishedBy: ids.creator },
      publishedAt: builtAt,
    })
    .run();
}

it('keeps unreleased work out of a public repository until it is released, and a draft until it is one no more', async () => {
  const { deps, call, open, paint, later, committed, tell, waiting } = await studio();
  deps.db.update(schema.games).set({ repoVisibility: 'public' }).run();
  await paint(await open(), '2,2', 'E');
  expect((await call('POST', '/scenes', { name: 'Try-out' })).status).toBeLessThan(300);
  await later(90);
  expect(committed()).toEqual([]);
  expect(tell).not.toHaveBeenCalled();

  release(deps, 7, new Date(Date.now() - 60_000).toISOString());
  await later(10);
  expect(committed()).toEqual([]);
  release(deps, 8, new Date(Date.now() + 1_000).toISOString());
  await later(10);
  expect(committed().map(({ files }) => files[0]!.path)).toEqual(['scenes/goblin-cave.scene.json']);
  expect(waiting()).toEqual([expect.objectContaining({ kind: 'scene' })]);
});

it('lets only the owner put unreleased work in a public repository', async () => {
  const { deps, open, paint, tick, waiting, committed } = await studio();
  deps.db.update(schema.games).set({ repoVisibility: 'public' }).run();
  await paint(await open(), '2,2', 'E');
  const { app } = await makeApp(deps);
  const letIn = (userId: string) =>
    app.request(`/api/v1/games/${ids.game}`, {
      method: 'PATCH',
      headers: { ...asUser(userId), 'content-type': 'application/json' },
      body: JSON.stringify({ unreleasedInGit: true }),
    });
  expect((await letIn('u-stranger')).ok).toBe(false);
  await tick();
  expect(waiting()).toHaveLength(1);
  expect((await letIn(ids.creator)).status).toBe(200);
  await tick();
  expect([waiting(), committed()[0]]).toEqual([[], expect.not.objectContaining({ unreleased: true })]);
});

it('marks unreleased work, and tells the operator when a repository taken for private turns out to be public', async () => {
  const { open, paint, later, execute, committed, tell } = await studio();
  await paint(await open(), '2,2', 'E');
  execute.mockResolvedValue(refused('everyone can read this repository'));
  await later(61);
  expect(committed()[0]).toMatchObject({ unreleased: true });
  expect(tell).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('everyone can read this repository'));
});
