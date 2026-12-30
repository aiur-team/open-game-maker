import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { SceneDoc, SceneEntry, ScenePool } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { sha256Canonical } from '@ogm/design-log';
import { eq } from 'drizzle-orm';
import { afterEach, expect, it, vi } from 'vitest';

import { record, redo, undo, type History } from '../../../../apps/web/src/features/editor/map/edit.js';
import {
  readScene,
  saveScene,
  sceneWork,
  setSceneDrawing,
} from '../../../../apps/web/src/features/editor/scenes/scene-work.js';
import { publishStaged, stageArtifact } from '../../src/builds/publish.js';
import { decideScene, recordSceneCheck, type SceneDecision } from '../../src/scenes/settings.js';
import { blankScene, readSceneHead, writeScene } from '../../src/scenes/store.js';
import { asUser, demoteToPlayer, installUsers, makeApp } from '../helpers.js';
import { browserFetch } from '../saves-web-client.fixture.js';
import { builtFiles, CHECK_ID, completeRun, ids, manifest, SHA, world } from './fixtures.js';

// The map maker listens on the browser's window, and its sounds need a browser.
vi.hoisted(() => vi.stubGlobal('window', new EventTarget()));
vi.mock('../../../../apps/web/src/lib/sound', () => ({ cue: () => undefined }));

afterEach(() => {
  vi.unstubAllGlobals();
});

const POOL = 'scene-pool.v1.json';
const SLUG = 'castle-game';
const editorCategories = [
  {
    ...{ id: 'map', label: 'Map', icon: 'map-folded', canvas: 'scene' },
    subcategories: [{ id: 'scenes', label: 'Scenes', kind: 'scenes', pool: { label: 'Dungeon pool' } }],
  },
];
type Deps = ReturnType<typeof world>['deps'];
type Entry = ScenePool['scenes'][number];

const entry = (scene: string, rev = 7): Entry => ({ rev, doc: blankScene(SLUG, scene) });

/** Saves a scene as the creator, `saves` times, and records what they decided. */
function save(deps: Deps, scene: string, decision: SceneDecision = {}, doc: Partial<SceneDoc> = {}, saves = 1): number {
  for (let step = 1; step <= saves; step += 1)
    writeScene(deps.db, ids.game, {
      doc: { ...blankScene(SLUG, scene), bounds: { width: step, height: 4 }, ...doc },
      ...{ baseRev: readSceneHead(deps.db, ids.game, scene)?.rev ?? 0, author: 'creator', source: 'editor', label: '' },
      now: new Date(),
    });
  decideScene(deps.db, ids.game, scene, decision);
  return readSceneHead(deps.db, ids.game, scene)!.rev;
}
function check(deps: Deps, scene: string, rev: number, refused: string | null = null) {
  const row = deps.db.select().from(schema.sceneSettings).where(eq(schema.sceneSettings.scene, scene)).get()!;
  recordSceneCheck(deps.db, ids.game, scene, { rev, fields: JSON.parse(row.fields), refused });
}

/** Publishes a build of the game with this pool file, for a game that declares a pool unless told otherwise. */
async function publishBuild(deps: Deps, pool?: unknown, declared = true) {
  completeRun(deps);
  const files = builtFiles();
  if (declared) writeFileSync(join(files, 'manifest.json'), JSON.stringify({ ...manifest(), editorCategories }));
  if (pool !== undefined) writeFileSync(join(files, POOL), typeof pool === 'string' ? pool : JSON.stringify(pool));
  const archive = execFileSync('tar', ['--format=ustar', '-czf', '-', '-C', files, '.']);
  await stageArtifact(deps, ids.job, SHA, archive, CHECK_ID);
  const outcome = await publishStaged(deps, ids.job);
  const build = outcome?.state === 'done' ? join(deps.config.gamesRoot, ids.game, outcome.buildId) : '';
  const file = join(build, POOL);
  const scenes = build && existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as ScenePool).scenes : undefined;
  return { outcome, build, file, scenes, ids: scenes?.map(({ doc }) => doc.scene).sort() };
}

it('puts only the scenes the game accepted at their current revision into the build', async () => {
  const { deps } = world();
  const fields = { type: 'room', floors: [2, 3], chance: 35 };
  const accepted = save(deps, 'accepted', { fields });
  check(deps, 'accepted', accepted);
  save(deps, 'unchecked');
  check(deps, 'refused', save(deps, 'refused'), 'door not connected');
  check(deps, 'draft', save(deps, 'draft', { inPool: false }));
  check(deps, 'deleted', save(deps, 'deleted', { deleted: true }));
  /* Accepted once, then changed: the game has not seen what is saved now. */
  check(deps, 'changed', save(deps, 'changed'));
  save(deps, 'changed', {}, {}, 2);

  const { scenes } = await publishBuild(deps);

  expect(scenes).toEqual([{ ...readSceneHead(deps.db, ids.game, 'accepted'), fields }]);
});

it('keeps an agent’s scene from players until a creator puts it in the pool', async () => {
  const { deps } = world();
  const push = (scene: string, baseRev: number, doc: SceneDoc) =>
    expect(
      writeScene(deps.db, ids.game, {
        doc: { ...doc, layers: { ...doc.layers, extra: { kind: 'objects', order: 3 } } },
        ...{ baseRev, author: 'agent:1300', source: 'cli', label: '', now: new Date() },
      }),
    ).toMatchObject({ ok: true, head: { rev: baseRev + 1 } });
  push('harbour', 0, blankScene(SLUG, 'harbour'));
  recordSceneCheck(deps.db, ids.game, 'harbour', { rev: 1, fields: {}, refused: null });
  /* The game accepted the creator's scene as it was before the agent went on. */
  check(deps, 'crypt', save(deps, 'crypt'));
  push('crypt', 1, readSceneHead(deps.db, ids.game, 'crypt')!.doc);
  expect((await publishBuild(deps)).scenes).toBeUndefined();
});

it('publishes an agent’s scene that a creator put in the pool', async () => {
  const { deps } = world();
  writeScene(deps.db, ids.game, {
    doc: { ...blankScene(SLUG, 'harbour'), bounds: { width: 3, height: 4 } },
    ...{ baseRev: 0, author: 'agent:1300', source: 'cli', label: '', now: new Date() },
  });
  decideScene(deps.db, ids.game, 'harbour', { inPool: true });
  check(deps, 'harbour', 1);
  expect((await publishBuild(deps)).ids).toEqual(['harbour']);
});

it.each([
  ['painted', ['0,0', '1,0', '2,0']],
  ['moved', ['0,1', '1,0']],
  ['erased', ['1,0']],
])('puts a scene into the build as the map maker shows it after Undo and Redo: a tile %s', async (name, changed) => {
  const painted = ['0,0', '1,0'];
  const floor = (cells: string[]): SceneDoc['layers'] => ({
    floor: { kind: 'tiles', order: 0, tiles: Object.fromEntries(cells.map((cell) => [cell, { asset: 'stone' }])) },
  });
  const paint = (history: History) => record(history, { ...history.present, layers: floor(changed) });
  const steps = [paint, undo, redo, undo];
  for (const count of steps.keys()) {
    const { deps } = world();
    vi.stubGlobal('fetch', browserFetch((await makeApp(deps)).app, ids.user));
    const scene = `${name}-${count}`;
    save(deps, scene, {}, { layers: floor(painted) });
    await readScene(ids.game, scene);
    for (const step of steps.slice(0, count + 1)) {
      const drawing = sceneWork(ids.game, scene).drawing!;
      setSceneDrawing(ids.game, scene, { ...drawing, history: step(drawing.history) });
      expect(await saveScene(ids.game, scene)).toBe(true);
    }
    const { rev, history } = sceneWork(ids.game, scene).drawing!;
    check(deps, scene, rev);

    const { scenes } = await publishBuild(deps);

    expect(scenes).toMatchObject([{ rev, doc: history.present }]);
    expect(Object.keys(scenes![0]!.doc.layers.floor!.tiles!).sort()).toEqual(count % 2 ? painted : changed);
  }
});

it('merges with the pool the build brings, scene by scene', async () => {
  const { deps } = world();
  /* `inherited` is in the build only, as a fork's scenes from its original are. */
  const brought = ['inherited', 'removed', 'refused', 'accepted', 'unchecked'].map((scene) => entry(scene));
  save(deps, 'removed', { inPool: false });
  check(deps, 'refused', save(deps, 'refused'), 'nothing placed');
  const rev = save(deps, 'accepted', {}, {}, 2);
  check(deps, 'accepted', rev);
  save(deps, 'unchecked');

  const { scenes } = await publishBuild(deps, { version: 1, scenes: brought });

  expect(scenes?.map(({ doc, rev: at }) => [doc.scene, at])).toEqual([
    ['inherited', 7],
    ['accepted', rev],
    ['unchecked', 7],
  ]);
});

it('seals the pool with the build: later changes reach players only with another build', async () => {
  const { deps } = world();
  const fields = { theme: 'crypt' };
  const rev = save(deps, 'crypt-hall', { fields });
  check(deps, 'crypt-hall', rev);
  const { build, file } = await publishBuild(deps);

  const bytes = readFileSync(file);
  const plan = JSON.parse(readFileSync(join(build, 'assets', 'cache-plan.json'), 'utf8')) as {
    entries: { sourcePath?: string; sha256: string }[];
  };
  expect(plan.entries.find(({ sourcePath }) => sourcePath === POOL)?.sha256).toBe(
    createHash('sha256').update(bytes).digest('hex'),
  );

  save(deps, 'crypt-hall', { inPool: false }, {}, 3);
  const now = new Date();
  const email = 'player@example.test';
  deps.db
    .insert(schema.user)
    .values({ id: 'player', email, name: 'Player', emailVerified: true, createdAt: now, updatedAt: now })
    .run();
  deps.db
    .insert(schema.gameAccess)
    .values({ gameId: ids.game, email, access: 'play', updatedBy: ids.user, updatedAt: now.toISOString() })
    .run();
  installUsers(deps, [
    { kind: 'user', userId: 'player', displayName: 'Player', platformRole: 'none', capability: 'creator', email },
  ]);
  demoteToPlayer(deps, email);
  const { app } = await makeApp(deps);
  const get = async (path: string) => {
    const response = await app.request(`/api/v1/games/${ids.game}/scenes${path}`, { headers: asUser('player') });
    return (await response.json()) as { scenes: SceneEntry[] };
  };
  const buildId = build.slice(build.lastIndexOf('/') + 1);
  const doc = { ...blankScene(SLUG, 'crypt-hall'), bounds: { width: 1, height: 4 } };
  doc.layers = { objects: { ...doc.layers.objects!, lockedBy: 'creator' } };
  const ref = { scene: 'crypt-hall', rev, hash: sha256Canonical(doc) };
  expect(await get(`?build=${buildId}&fields=1`)).toEqual({ scenes: [{ ...ref, fields }] });
  /* A game reads a head strictly, and an older web tab passes on whatever the list holds. */
  expect(await get(`?build=${buildId}`)).toEqual({ scenes: [ref] });
  expect(await get(`/crypt-hall?build=${buildId}&rev=${rev}&hash=${ref.hash}`)).toEqual({ head: { rev, doc } });
  expect(readFileSync(file)).toEqual(bytes);
});

it('fails the publish with a reason instead of shipping part of a pool', async () => {
  const refusal = async (pool?: unknown, prepare: (deps: Deps) => void = () => undefined) => {
    const { deps } = world();
    prepare(deps);
    const { outcome } = await publishBuild(deps, pool);
    const game = join(deps.config.gamesRoot, ids.game);
    expect(existsSync(game) ? readdirSync(game) : []).toEqual([]);
    const [job] = deps.db.select().from(schema.jobs).all();
    const reason = outcome?.state === 'failed' ? outcome.reason : undefined;
    expect(JSON.parse(job!.failureReasons!)).toEqual([reason]);
    return reason;
  };
  const objects = Object.fromEntries(
    Array.from({ length: 9000 }, (_, index) => [
      `piece-${index}`,
      { asset: 'a'.repeat(200), layer: 'objects', pose: { x: 1, y: 1 } },
    ]),
  );
  expect(await refusal(undefined, (deps) => check(deps, 'huge', save(deps, 'huge', {}, { objects })))).toMatch(
    /^scene_pool_too_large: 1 scenes in 2\.\d MiB/,
  );
  const full = { version: 1, scenes: Array.from({ length: 1000 }, (_, index) => entry(`room-${index}`)) };
  expect(await refusal(full, (deps) => check(deps, 'one-more', save(deps, 'one-more')))).toMatch(
    /^scene_pool_too_large: 1001 scenes/,
  );
  expect(await refusal('not a pool')).toBe('scene_pool_invalid');
  const foreign = { version: 1, scenes: [{ rev: 1, doc: blankScene('another-game', 'hall') }] };
  expect(await refusal(foreign)).toBe('scene_pool_invalid');
}, 60_000);

it('leaves the build of a game without a declared pool alone', async () => {
  const { deps } = world();
  check(deps, 'crypt-hall', save(deps, 'crypt-hall'));
  const own = JSON.stringify({ version: 1, scenes: [entry('hall')] }, null, 2);
  const { file } = await publishBuild(deps, own, false);
  expect(readFileSync(file, 'utf8')).toBe(own);
  const without = world();
  check(without.deps, 'crypt-hall', save(without.deps, 'crypt-hall'));
  expect((await publishBuild(without.deps, undefined, false)).scenes).toBeUndefined();
});
