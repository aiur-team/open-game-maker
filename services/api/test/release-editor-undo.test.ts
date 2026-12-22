import type { ControlDecl, DesignDoc, Entity, GameManifest, Release } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { afterEach, expect, it, vi } from 'vitest';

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
import { designDoc, gravityControl, ids, insertBuild, publish, setup } from './release-fixtures.js';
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
  const { deps, source, operations } = setup();
  deps.db.update(schema.games).set({ visibility: 'listed' }).where(eq(schema.games.id, ids.game)).run();
  insertBuild(deps, source);
  source.set(ids.game, ids.build, built(base), manifest);
  deps.db.update(schema.branches).set({ latestBuildId: ids.build }).where(eq(schema.branches.id, ids.main)).run();
  installUsers(deps, [
    { kind: 'user', userId: 'u-player', email: 'player@example.test', platformRole: 'none', capability: 'player' },
  ]);
  const { app } = await makeApp(deps);
  getDesignRuntime(deps).source = source;
  vi.stubGlobal('fetch', browserFetch(app, ids.user));
  const lease = await acquireLease(ids.game, 'main', 'browser');
  if (!lease.ok) throw new Error('no lease');
  /** The game in the editor. It keeps what it shows when it refuses a design. */
  const game = { shows: built(base), refuses: false };
  const store = createEditorSession({
    sessionId: 'browser',
    leaseToken: lease.lease.token,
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
  return {
    game,
    deps,
    source,
    operations,
    store,
    shown: () => store.getState().doc,
    /** The build publisher switches the editor to a build made from what the last release wrote into the game's files. */
    async nextBuild(changed: Partial<GameManifest> = {}) {
      const written = operations.findLast((operation) => operation.kind === 'fold_design');
      const files = written ? (JSON.parse(written.files[0]!.content) as DesignDoc) : base;
      insertBuild(deps, source, { id: ids.build2 });
      source.set(ids.game, ids.build2, built(files), { ...manifest, ...changed });
      const branch = resolveBranch(deps.sqlite, ids.game, 'main');
      await switchBranchBuild(deps.sqlite, source, branch, ids.build2, { actor: ids.user, token: 0 });
      return (await getDesignSnapshot(ids.game, 'main')).doc;
    },
    async released(buildId: string = ids.build) {
      const response = await publish(app, buildId);
      expect(response.status, await response.clone().text()).toBe(201);
      const { id } = (await response.json()) as Release;
      const played = await app.request(`/api/v1/games/${ids.game}/builds/${buildId}/design?release=${id}`, {
        headers: asUser('u-player'),
      });
      expect(played.status).toBe(200);
      return ((await played.json()) as { doc: DesignDoc }).doc;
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
  expect(await released(ids.build2)).toEqual(next);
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
  expect(await released(ids.build2)).toEqual(next);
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
  expect(await released(ids.build2)).toEqual(next);
});

it('ships what the editor shows while a value that a new build no longer allows waits for a choice', async () => {
  const { store, shown, released, nextBuild } = await editor();
  await store.getState().submit(set('world.gravity', 9)(shown()));

  const next = await nextBuild({
    controls: [{ ...gravityControl, widget: { kind: 'slider', min: 0, max: 5 } }, speed],
  } as Partial<GameManifest>);

  expect(next).toEqual(base);
  expect(await released(ids.build2)).toEqual(next);
});
