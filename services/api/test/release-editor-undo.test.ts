import { isDeepStrictEqual } from 'node:util';

import type { ControlDecl, DesignDoc, Entity, GameManifest, Release } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';

// The editor's own session, run against this app: it saves an undo of a thing without commands (#3864).
import { acquireLease, getDesignSnapshot, postTransaction } from '../../../apps/web/src/features/editor/api.js';
import { createEditorSession } from '../../../apps/web/src/features/editor/session.js';
import {
  createEntityIntent,
  createIntent,
  deleteEntityIntent,
  placedEntity,
  updateEntityPoseIntent,
  updateSceneryTransformIntent,
  type EditorIntent,
} from '../../../apps/web/src/features/editor/transactions.js';
import { sceneryFromDesign, sceneryToDesign } from '../../../packages/sdk/src/scenery/design.js';
import { paintedSceneryControls } from '../../../packages/sdk/src/scenery/painted-controls.js';
import { switchBranchBuild } from '../src/design/reapply.js';
import { getDesignRuntime } from '../src/design/routes.js';
import { resolveBranch } from '../src/design/store.js';
import { asUser, installUsers, makeApp } from './helpers.js';
import { designDoc, gravityControl, ids, insertBuild, publish, setup, sha } from './release-fixtures.js';
import { browserFetch } from './saves-web-client.fixture.js';

// Its sounds need a browser.
vi.mock('../../../apps/web/src/lib/sound', () => ({ cue: () => undefined }));

afterEach(() => {
  vi.unstubAllGlobals();
});

const goblin = 'e_01BX5ZZKBKACTAV9WEVGEMMVR1';
const oak = 'e_01BX5ZZKBKACTAV9WEVGEMMVR2';
const at = (x: number) => ({ position: [x, 0, 0] as [number, number, number] });
const own = (id: string, prefab: string, props: Entity['props']): Entity => ({
  id,
  prefab,
  level: 'main',
  origin: 'build',
  props,
});
const base: DesignDoc = {
  ...designDoc(),
  entities: {
    [goblin]: own(goblin, 'goblin', { pose: at(1), 'enemy.speed': 1 }),
    [oak]: own(oak, 'scenery:oak', { pose: at(2) }),
  },
};
const speed: ControlDecl = {
  id: 'enemy.speed',
  label: 'Speed',
  scope: 'instance',
  path: '/props/enemy.speed',
  widget: { kind: 'slider', min: 0, max: 10 },
  default: 1,
};
const manifest = {
  id: 'fixture',
  sdk: '^1.0.0',
  title: 'Fixture',
  inputs: { actions: {} },
  presentation: { orientation: 'any', minLogical: { w: 320, h: 180 }, fit: 'responsive' },
  view: 'topdown',
  dimension: '2d',
  capabilities: [],
  palette: { categories: [], items: [] },
  tools: [],
  gizmos: {},
  saves: false,
  overrides: { aliases: {}, retired: [] },
  controls: [gravityControl, speed, ...paintedSceneryControls],
} as unknown as GameManifest;

/** What a game's scenery file has of a design. */
const scenery = ({ globals, ...doc }: DesignDoc) => {
  const camera = { position: [8, 8, 8], target: [0, 0, 0], zoom: 1 };
  const settings = { version: 1, terrain: [], lighting: 'warm-forest', camera };
  const design = { ...doc, globals: { 'scenery.settings': settings, ...globals } };
  const { items, ...file } = sceneryFromDesign(design, [{ id: 'oak' }, { id: 'tree' }]);
  return { ...file, items: items.sort((left, right) => left.id.localeCompare(right.id)) };
};
/** The build of a game that keeps its scenery in that file, where a thing gets another id. */
const withSceneryFile = (doc: DesignDoc) => {
  const rest = <Value>(section: Record<string, Value>, keep: (id: string, value: Value) => boolean) =>
    Object.fromEntries(Object.entries(section).filter(([id, value]) => keep(id, value)));
  const globals = rest(doc.globals, (id) => !id.startsWith('scenery.'));
  const entities = rest(doc.entities, (_id, { prefab }) => !prefab.startsWith('scenery:'));
  return sceneryToDesign(scenery(doc), { ...doc, globals, entities }, (item) => item.replace('e_0', 'e_7'));
};

/** The game open in the creator's editor, and what a player gets of its newest release. */
async function editor(built = (doc: DesignDoc) => doc) {
  const { deps, source, commit } = setup();
  /** The game's files on main: a release writes them, a rollback restores them, and a build is made from them. */
  const files = new Map([[sha, base]]);
  let main = sha;
  commit.mockImplementation(async (op) => {
    if (op.kind !== 'fold_design' && op.kind !== 'restore_game') return { ok: true, sha: main };
    if (op.kind === 'fold_design' && !isDeepStrictEqual(files.get(op.base), files.get(main))) {
      const detail = 'game changed since the build';
      return { ok: false, verdict: { allowed: false, reasons: [{ code: 'denylist', detail }] } };
    }
    const doc = op.kind === 'fold_design' ? (JSON.parse(op.files[0]!.content) as DesignDoc) : files.get(op.sha)!;
    main = files.size.toString(16).padStart(40, '0');
    files.set(main, doc);
    return { ok: true, sha: main };
  });

  deps.db.update(schema.games).set({ visibility: 'listed' }).where(eq(schema.games.id, ids.game)).run();
  let build: string = insertBuild(deps, source);
  source.set(ids.game, build, built(base), manifest);
  deps.db.update(schema.branches).set({ latestBuildId: build }).where(eq(schema.branches.id, ids.main)).run();
  installUsers(deps, [
    { kind: 'user', userId: 'u-player', email: 'player@example.test', platformRole: 'none', capability: 'player' },
  ]);
  const { app } = await makeApp(deps);
  getDesignRuntime(deps).source = source;
  vi.stubGlobal('fetch', browserFetch(app, ids.user));
  const lease = await acquireLease(ids.game, 'main', 'browser');
  if (!lease.ok) throw new Error('no lease');
  const leaseToken = lease.lease.token;
  /** The game in the editor. It keeps what it shows when it refuses a design. */
  const game = { shows: built(base), refuses: false };
  const open = async () =>
    createEditorSession({
      sessionId: 'browser',
      leaseToken,
      snapshot: await getDesignSnapshot(ids.game, 'main'),
      api: {
        postTransaction: (body, signal) => postTransaction(ids.game, 'main', body, signal),
        getSnapshot: (signal) => getDesignSnapshot(ids.game, 'main', signal),
      },
      applyDesign: (doc, _patches, _rev, refused) => {
        if (game.refuses) refused?.('This game has no room for it', game.shows);
        else game.shows = doc;
      },
    });
  let store = await open();
  const releases: string[] = [];
  let builds = 0;
  /** A build starts from the files as they are, and names the release that is live. */
  const start = () => {
    const { live } = deps.db.select({ live: schema.games.publishedReleaseId }).from(schema.games).get()!;
    return { gitSha: main, doc: files.get(main)!, live };
  };
  return {
    game,
    /** The editor's session on the present build. */
    get store() {
      return store;
    },
    shown: () => store.getState().doc,
    start,
    /** The build publisher switches the editor to a build. */
    async nextBuild(made = start(), changed: Partial<GameManifest> = {}) {
      build = insertBuild(deps, source, { id: `build_01BX5ZZKBKACTAV9WEVGEMMVR${++builds}` });
      const releaseNotesJson = JSON.stringify({ baseReleaseId: made.live, baseSha: null, entries: [] });
      const row = { gitSha: made.gitSha, releaseNotesJson };
      deps.db.update(schema.builds).set(row).where(eq(schema.builds.id, build)).run();
      source.set(ids.game, build, built(made.doc), { ...manifest, ...changed });
      const branch = resolveBranch(deps.sqlite, ids.game, 'main');
      await switchBranchBuild(deps.sqlite, source, branch, build, { actor: ids.user, token: 0 });
      store = await open();
      return store.getState().doc;
    },
    async released() {
      const response = await publish(app, build);
      expect(response.status, await response.clone().text()).toBe(201);
      const { id } = (await response.json()) as Release;
      releases.push(id);
      const played = await app.request(`/api/v1/games/${ids.game}/builds/${build}/design?release=${id}`, {
        headers: asUser('u-player'),
      });
      expect(played.status).toBe(200);
      return ((await played.json()) as { doc: DesignDoc }).doc;
    },
    /** Restores a release, the first being 0. */
    async rollback(release: number) {
      const response = await app.request(`/api/v1/games/${ids.game}/rollback`, {
        method: 'POST',
        headers: { ...asUser(ids.user), 'content-type': 'application/json' },
        body: JSON.stringify({ releaseId: releases[release] }),
      });
      expect(response.status, await response.clone().text()).toBe(201);
    },
  };
}

type Change = (doc: DesignDoc) => EditorIntent;
/** The thing the creator placed: nothing else in the game is a tree, and no other goblin is there. */
const placed = ({ entities }: DesignDoc) =>
  Object.keys(entities).find((id) => id !== goblin && ['goblin', 'scenery:tree'].includes(entities[id]!.prefab))!;
const place =
  (prefab: string): Change =>
  (doc) =>
    createEntityIntent(doc, placedEntity(manifest, prefab, at(5)), `Placed ${prefab}`);
const move =
  (which: (doc: DesignDoc) => string): Change =>
  (doc) =>
    updateEntityPoseIntent(doc, which(doc), at(9), 'Moved');
const grow =
  (which: (doc: DesignDoc) => string): Change =>
  (doc) =>
    updateSceneryTransformIntent(doc, which(doc), at(9), [2, 2, 2], 'Grew');
const remove =
  (which: (doc: DesignDoc) => string): Change =>
  (doc) =>
    deleteEntityIntent(doc, which(doc), 'Removed');
const set =
  (control: string, value: number, which?: (doc: DesignDoc) => string): Change =>
  (doc) =>
    createIntent(doc, [{ op: 'set', control, targets: which ? [which(doc)] : 'global', value }], `Set ${control}`);
const theGoblin = () => goblin;
const theOak = ({ entities }: DesignDoc) => Object.keys(entities).find((id) => entities[id]!.prefab === 'scenery:oak')!;

const cases: [string, Change[]][] = [
  ['a thing from the catalogue, placed', [place('scenery:tree')]],
  ['a thing from the catalogue, moved', [place('scenery:tree'), move(placed)]],
  ['a thing from the catalogue, made bigger', [place('scenery:tree'), grow(placed)]],
  ['a thing from the catalogue, set deeper', [place('scenery:tree'), set('scenery.depth', 3, placed)]],
  ['a thing from the catalogue, removed', [place('scenery:tree'), remove(placed)]],
  ['scenery of the game, moved', [move(theOak)]],
  ['scenery of the game, made bigger', [grow(theOak)]],
  ['scenery of the game, removed', [remove(theOak)]],
  ['another of the game’s own things, placed', [place('goblin')]],
  ['another of the game’s own things, moved', [place('goblin'), move(placed)]],
  ['another of the game’s own things, removed', [place('goblin'), remove(placed)]],
  ['the game’s own thing, moved', [move(theGoblin)]],
  ['the game’s own thing, removed', [remove(theGoblin)]],
  ['the game’s own thing, removed after a move', [move(theGoblin), remove(theGoblin)]],
  ['the game’s own thing, removed after a change to its values', [set('enemy.speed', 4, theGoblin), remove(theGoblin)]],
  ['a value of the game', [set('world.gravity', 4)]],
  ['a value of one of the game’s things', [set('enemy.speed', 4, theGoblin)]],
  ['a value of a placed thing', [place('goblin'), set('enemy.speed', 4, placed)]],
];

it.each(cases)('ships what the editor shows after Undo and Redo: %s', async (_name, changes) => {
  const { store, shown, released } = await editor();
  for (const change of changes.slice(0, -1)) await store.getState().submit(change(shown()));
  const before = shown();
  await store.getState().submit(changes.at(-1)!(before));
  const after = shown();
  expect(after).not.toEqual(before);

  expect(await released()).toEqual(after);
  for (const [step, expected] of [
    ['undo', before],
    ['redo', after],
    ['undo', before],
  ] as const) {
    await store.getState()[step]();
    expect(shown()).toEqual(expected);
    expect(await released()).toEqual(expected);
  }
});

/** A thing that a build is without is placed anew, as the creator's: `origin` may differ. */
const things = ({ globals, entities }: DesignDoc) => ({
  globals,
  entities: Object.values(entities)
    .map(({ id, prefab, level, props }) => ({ id, prefab, level, props }))
    .sort((left, right) => left.id.localeCompare(right.id)),
});

it.each(cases)('stays undone in a build made from the release before the undo: %s', async (_name, changes) => {
  const { store, shown, released, nextBuild } = await editor();
  for (const change of changes.slice(0, -1)) await store.getState().submit(change(shown()));
  const before = shown();
  await store.getState().submit(changes.at(-1)!(before));
  await released();
  await store.getState().undo();

  const next = await nextBuild();
  expect(things(next)).toEqual(things(before));
  expect(await released()).toEqual(next);
});

it.each(cases)('stays redone in a build made from the release before the redo: %s', async (_name, changes) => {
  const { store, shown, released, nextBuild } = await editor();
  for (const change of changes) await store.getState().submit(change(shown()));
  const after = shown();
  await released();
  await store.getState().undo();
  await released();
  await store.getState().redo();

  const next = await nextBuild();
  expect(things(next)).toEqual(things(after));
  expect(await released()).toEqual(next);
});

it.each(cases)('ships nothing of a change that the game refuses: %s', async (_name, changes) => {
  const { game, store, shown, released } = await editor();
  for (const change of changes.slice(0, -1)) await store.getState().submit(change(shown()));
  const before = shown();
  game.refuses = true;
  await store.getState().submit(changes.at(-1)!(before));
  await vi.waitFor(async () => {
    expect(shown()).toEqual(before);
    expect((await getDesignSnapshot(ids.game, 'main')).doc).toEqual(before);
  });

  expect(await released()).toEqual(before);
});

const ofScenery = cases.filter(([name]) => /catalogue|scenery/u.test(name));
ofScenery.push(
  ['scenery of the game, set deeper', [set('scenery.depth', 3, theOak)]],
  ['scenery of the game, with another parallax', [set('scenery.parallax', 0.5, theOak)]],
);

it.each(ofScenery)('stays as the editor shows it in a game with a scenery file: %s', async (_name, changes) => {
  const { store, shown, released, nextBuild } = await editor(withSceneryFile);
  for (const change of changes.slice(0, -1)) await store.getState().submit(change(shown()));
  const before = shown();
  await store.getState().submit(changes.at(-1)!(before));
  expect(scenery(await released())).not.toEqual(scenery(before));
  await store.getState().undo();

  const next = await nextBuild();
  expect(scenery(next)).toEqual(scenery(before));
  expect(await released()).toEqual(next);
});

it('ships what the editor shows while a value that a new build no longer allows waits for a choice', async () => {
  const { store, shown, released, start, nextBuild } = await editor();
  await store.getState().submit(set('world.gravity', 9)(shown()));

  const next = await nextBuild(start(), {
    controls: [{ ...gravityControl, widget: { kind: 'slider', min: 0, max: 5 } }, speed],
  } as Partial<GameManifest>);

  expect(next).toEqual(base);
  expect(await released()).toEqual(next);
});

type World = Awaited<ReturnType<typeof editor>>;
/** Publishes a change in a game whose builds do not come in turn with its releases. Returns what the editor must show. */
const outOfTurn: [string, (world: World, change: Change, same: (doc: DesignDoc) => unknown) => Promise<DesignDoc>][] = [
  [
    'published while a build was on its way',
    async (world, change, same) => {
      const early = world.start();
      await world.store.getState().submit(change(world.shown()));
      const after = world.shown();
      await world.released();
      expect(same(await world.nextBuild(early))).toEqual(same(after));
      return after;
    },
  ],
  [
    'published while a build was on its way, then undone',
    async (world, change, same) => {
      const early = world.start();
      const before = world.shown();
      await world.store.getState().submit(change(before));
      await world.released();
      await world.store.getState().undo();
      expect(same(await world.nextBuild(early))).toEqual(same(before));
      return before;
    },
  ],
  [
    'published, with a rollback to the release before',
    async (world, change) => {
      await world.released();
      await world.store.getState().submit(change(world.shown()));
      await world.released();
      await world.rollback(0);
      return world.shown();
    },
  ],
  [
    'published and undone, with a rollback to the release that had it',
    async (world, change) => {
      await world.store.getState().submit(change(world.shown()));
      await world.released();
      await world.store.getState().undo();
      await world.released();
      await world.rollback(0);
      return world.shown();
    },
  ],
  [
    'published, with a build that was made from an older release and came last',
    async (world, change) => {
      const early = world.start();
      await world.store.getState().submit(change(world.shown()));
      const after = world.shown();
      await world.released();
      await world.nextBuild();
      await world.nextBuild(early);
      return after;
    },
  ],
];

describe.each(outOfTurn)('%s', (_name, publishes) => {
  it.each(cases)('the next build has it as the editor showed it: %s', async (_case, changes) => {
    const world = await editor();
    for (const change of changes.slice(0, -1)) await world.store.getState().submit(change(world.shown()));
    const expected = await publishes(world, changes.at(-1)!, things);

    const next = await world.nextBuild();
    expect(things(next)).toEqual(things(expected));
    expect(await world.released()).toEqual(next);
  });

  it.each(ofScenery)('also in a game with a scenery file: %s', async (_case, changes) => {
    const world = await editor(withSceneryFile);
    for (const change of changes.slice(0, -1)) await world.store.getState().submit(change(world.shown()));
    const expected = await publishes(world, changes.at(-1)!, scenery);

    const next = await world.nextBuild();
    expect(scenery(next)).toEqual(scenery(expected));
    expect(await world.released()).toEqual(next);
  });
});

it('leaves what he published to the chat, but not what he changed since', async () => {
  const world = await editor();
  await world.store.getState().submit(place('goblin')(world.shown()));
  await world.store.getState().submit(move(theOak)(world.shown()));
  await world.released();
  const mine = placed(world.shown());
  await world.store.getState().submit(move(theGoblin)(world.shown()));

  const made = world.start();
  const moved = structuredClone(made.doc);
  for (const id of [mine, goblin, oak]) moved.entities[id]!.props.pose = at(7);
  const next = await world.nextBuild({ ...made, doc: moved });
  expect([mine, goblin, oak].map((id) => next.entities[id]!.props.pose)).toEqual([at(7), at(9), at(7)]);

  const without = structuredClone(moved);
  delete without.entities[mine];
  expect((await world.nextBuild({ ...made, doc: without })).entities[mine]).toBeUndefined();
});
