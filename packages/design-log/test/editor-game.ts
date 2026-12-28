import type {
  DesignDoc,
  EditorCommand,
  Entity,
  GameManifest,
  OverrideKey,
  Patch,
  Transaction,
  WorkingSet,
} from '@ogm/contracts';

import { apply, fold, makeTransaction, reapply, reduce, type ReapplyResult } from '../src/index.js';
import { ids, transaction } from './helpers.js';

export const goblin = 'e_01BX5ZZKBKACTAV9WEVGEMMVR1';
export const oak = 'e_01BX5ZZKBKACTAV9WEVGEMMVR2';
export const at = (x: number) => ({ position: [x, 0, 0] });
export const thing = (
  id: string,
  prefab: string,
  props: Entity['props'],
  origin: Entity['origin'] = 'build',
): Entity => ({
  id,
  prefab,
  level: 'main',
  origin,
  props,
});
export const base: DesignDoc = {
  schemaVersion: 1,
  globals: { 'world.gravity': 9.8 },
  entities: {
    [goblin]: thing(goblin, 'goblin', { pose: at(1), 'enemy.speed': 1 }),
    [oak]: thing(oak, 'scenery:oak', { pose: at(2), layer: 'mid' }),
  },
};

type Change = { commands: EditorCommand[]; inverseCommands: EditorCommand[]; patches: Patch[]; inverse: Patch[] };

/** Saves every change as the editor does: the undo of a thing placed, moved or removed has patches, but no commands. */
export function editor(start = base, first?: Pick<Change, 'commands' | 'patches'>) {
  const txs: Transaction[] = [];
  const undo: Change[] = [];
  const redo: Change[] = [];
  let doc = start;
  const input = () => ({ gameId: ids.game, branchId: ids.branch, buildId: ids.build, baseDoc: start, txs });
  const save = ({ commands, patches }: Pick<Change, 'commands' | 'patches'>) => {
    doc = apply(doc, patches);
    txs.push(transaction(txs.length + 1, commands, patches));
  };
  if (first) save(first);
  const change = (next: Change) => {
    save(next);
    undo.push(next);
    redo.length = 0;
  };
  const thingChange = (command: string, args: Record<string, unknown>, patches: Patch[], inverse: Patch[]) =>
    change({ commands: [{ op: 'invoke', command, args }], inverseCommands: [], patches, inverse });
  return {
    txs,
    shown: () => doc,
    edits: () => reduce(input()),
    shipped: () => fold(start, reduce(input())).doc,
    place(value: Entity) {
      const path = ['entities', value.id];
      const { id: entityId, level: parent, prefab, props } = value;
      thingChange(
        'entity.create',
        { entityId, parent, prefab, props },
        [{ op: 'add', path, value }],
        [{ op: 'remove', path }],
      );
    },
    remove(id: string) {
      const path = ['entities', id];
      thingChange(
        'entity.delete',
        { entityId: id },
        [{ op: 'remove', path }],
        [{ op: 'add', path, value: doc.entities[id] }],
      );
    },
    move(id: string, x: number, { scale, turn }: { scale?: number[]; turn?: number } = {}) {
      const { props } = doc.entities[id]!;
      const path = ['entities', id, 'props'];
      const pose = turn ? { ...at(x), rotationY: turn } : at(x);
      const patches: Patch[] = [{ op: 'replace', path: [...path, 'pose'], value: pose }];
      const inverse: Patch[] = [{ op: 'replace', path: [...path, 'pose'], value: props.pose }];
      if (scale) {
        const at = [...path, 'scale'];
        patches.push({ op: props.scale ? 'replace' : 'add', path: at, value: scale });
        inverse.unshift(props.scale ? { op: 'replace', path: at, value: props.scale } : { op: 'remove', path: at });
      }
      thingChange('entity.transform', { entityId: id, pose, ...(scale ? { scale } : {}) }, patches, inverse);
    },
    set(control: string, value: number, target?: string, saved: 'now' | 'before inverse commands' = 'now') {
      const targets = target ? [target] : ('global' as const);
      const commands: EditorCommand[] = [{ op: 'set', control, targets, value }];
      const entry = reduce(input()).entries[`${control}@${target ?? 'global'}` as OverrideKey];
      const { patches, inverse } = makeTransaction(doc, commands);
      const back: EditorCommand = entry
        ? { op: 'set', control, targets, value: entry.value }
        : { op: 'reset', control, targets };
      change({ commands, inverseCommands: saved === 'now' ? [back] : [], patches, inverse });
    },
    undo() {
      const last = undo.pop();
      if (!last) return;
      save({ commands: last.inverseCommands, patches: last.inverse });
      redo.push(last);
    },
    redo() {
      const last = redo.pop();
      if (!last) return;
      save(last);
      undo.push(last);
    },
  };
}

export const manifest = {
  overrides: { aliases: {}, retired: [] },
  controls: [
    ['world.gravity', 'global'],
    ['tuning.floor', 'global'],
    ['enemy.speed', 'instance'],
    ['scenery.depth', 'instance'],
    ['scenery.parallax', 'instance'],
  ].map(([id, scope]) => ({
    id,
    label: id,
    scope,
    path: `/${id}`,
    widget: { kind: 'slider', min: 0, max: 20 },
    default: 1,
  })),
} as unknown as GameManifest;

/** The first change on a new build: the edits that go along, as the server saves them. */
export function switched({ rebased, switchPatches, report }: ReapplyResult) {
  const commands: EditorCommand[] = [
    { op: 'invoke', command: 'build.switch', args: { from: report.fromBuildId, to: report.toBuildId } },
  ];
  for (const { kind, entityId, ...args } of Object.values(rebased.entityOps))
    commands.push({ op: 'invoke', command: `entity.${kind}`, args: { entityId, ...args } });
  for (const { controlId: control, targetId, value } of Object.values(rebased.entries))
    commands.push({ op: 'set', control, targets: targetId === 'global' ? 'global' : [targetId], value });
  return { commands, patches: switchPatches };
}

/** A scenery thing as the game's scenery file keeps it, with every value in its place there. */
function filed({ id, prefab, level, props }: Entity) {
  const { pose, scale = [1, 1, 1], layer = 'mid', 'scenery.depth': depth, sceneryItemId = id } = props;
  const parallax = props['scenery.parallax'] ? { 'scenery.parallax': props['scenery.parallax'] } : {};
  const { position, rotationY = 0 } = pose as { position: number[]; rotationY?: number };
  const [x, y, z] = position;
  return {
    ...{ id: sceneryItemId as string, prefab, level },
    props: { layer, scale, ...parallax, pose: { position: [x, y, depth ?? z], rotationY } },
  };
}
export const isScenery = ({ prefab }: Entity) => prefab.startsWith('scenery:');

/** What the game's files had at one time, and what a build made from them is. */
export type Files = {
  doc: DesignDoc;
  /** The step at which a release wrote them. What he changed after that is not in them. */
  step: number;
  /** The release that was live then, by its edits, and the step of it. A build says which one that was. */
  live?: { edits: WorkingSet; step: number };
  /** The things that the chat changed in them, by the name they have there. */
  chat: ReadonlySet<string>;
};

/** The editor of a game whose releases write the edits into its files, and whose builds are made from those. */
export function game(sceneryFile: boolean, saysItsRelease = true) {
  /** A thing of the scenery file has its id there as its item's, and one of its own in the build. */
  const built = ({ entities, ...doc }: DesignDoc): DesignDoc => ({
    ...doc,
    entities: Object.fromEntries(
      Object.values(entities).map((entity) => {
        if (!sceneryFile || !isScenery(entity)) return [entity.id, entity];
        const { id: sceneryItemId, props, ...item } = filed(entity);
        const id = sceneryItemId.replace('e_0', 'e_7');
        return [id, { ...item, id, origin: 'creator', props: { ...props, sceneryItemId } }];
      }),
    ),
  });
  const onBuild = (doc: DesignDoc) => ({ buildId: ids.build, baseDoc: built(doc), manifest });
  let files: Files = { doc: base, step: 0, chat: new Set() };
  /** The files as the build, or its newest release, left them. */
  let written = files;
  let build = onBuild(base);
  let edit = editor(build.baseDoc);
  let earlier: WorkingSet[] = [edit.edits()];
  const releases: Files[] = [];
  const onTheWay: Files[] = [];
  return {
    edit: () => edit,
    /** Not possible when the files are not as the build or its last release left them. A check may refuse it afterwards. */
    release(step: number, passes = true): boolean {
      if (files !== written) return false;
      const edits = edit.edits();
      earlier = [edits, ...earlier];
      files = written = { ...files, doc: edit.shipped(), step, ...(passes ? { live: { edits, step } } : {}) };
      if (passes) releases.push(files);
      return true;
    },
    rollback(n: number) {
      if (releases.length) files = { ...releases[n % releases.length]! };
    },
    /** The chat takes a thing out of the files, moves it, or sets another depth in the scenery file. */
    chat({ n, x }: { n: number; x: number }) {
      const doc = structuredClone(files.doc);
      const things = Object.values(doc.entities);
      const thing = things[n % things.length];
      if (!thing) return;
      if (n % 3 === 0 && things.length > 1) delete doc.entities[thing.id];
      else if (n % 3 === 2 && sceneryFile && isScenery(thing)) thing.props['scenery.depth'] = 10 + x;
      else Object.assign(thing.props.pose as object, at(10 + x));
      const name = (thing.props.sceneryItemId as string | undefined) ?? thing.id;
      files = { ...files, doc, chat: new Set([...files.chat, name]) };
    },
    /** A build is on its way from now on, made from the files as they are. */
    start: () => void onTheWay.push(files),
    /** The editor switches to one of the builds on their way, or to a build made from the files as they are. */
    build(n?: number) {
      const from = n === undefined ? files : onTheWay.splice(n % onTheWay.length, 1)[0];
      if (!from) return undefined;
      const source = saysItsRelease && from.live ? earlier.indexOf(from.live.edits) : -1;
      const to = onBuild(from.doc);
      const result = reapply({
        from: build,
        to,
        workingSet: edit.edits(),
        earlier: { edits: earlier, source: source < 0 ? undefined : source },
        targetControls: [],
      });
      written = from;
      build = to;
      edit = editor(to.baseDoc, switched(result));
      earlier = [edit.edits()];
      // A refused release wrote the files too, but no build names it.
      return { from, known: source >= 0 && from.live?.step === from.step };
    },
  };
}

/** The design without the names its things have in one build, and without values that are their control's default. */
export function design({ globals, entities }: DesignDoc) {
  return {
    globals: Object.fromEntries(Object.entries(globals).filter(([, value]) => value !== 1)),
    things: Object.values(entities)
      .map((entity) => {
        const { id, prefab, level, props } = entity;
        return isScenery(entity) ? filed(entity) : { id, prefab, level, props };
      })
      .sort((left, right) => left.id.localeCompare(right.id)),
  };
}
