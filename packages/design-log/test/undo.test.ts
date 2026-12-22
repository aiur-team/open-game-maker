import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { DesignDoc, EditorCommand, Entity, GameManifest, OverrideKey, Patch, Transaction } from '@ogm/contracts';

import { apply, fold, makeTransaction, reapply, reduce, replay, type ReapplyResult } from '../src/index.js';
import type { Edits } from '../src/taken-back.js';
import { branch, ids, transaction } from './helpers.js';

const goblin = 'e_01BX5ZZKBKACTAV9WEVGEMMVR1';
const oak = 'e_01BX5ZZKBKACTAV9WEVGEMMVR2';
const at = (x: number) => ({ position: [x, 0, 0] });
const thing = (id: string, prefab: string, props: Entity['props'], origin: Entity['origin'] = 'build'): Entity => ({
  id,
  prefab,
  level: 'main',
  origin,
  props,
});
const base: DesignDoc = {
  schemaVersion: 1,
  globals: { 'world.gravity': 9.8 },
  entities: {
    [goblin]: thing(goblin, 'goblin', { pose: at(1), 'enemy.speed': 1 }),
    [oak]: thing(oak, 'scenery:oak', { pose: at(2), layer: 'mid' }),
  },
};

type Change = { commands: EditorCommand[]; inverseCommands: EditorCommand[]; patches: Patch[]; inverse: Patch[] };

/** Saves every change as the editor does: the undo of a thing placed, moved or removed has patches, but no commands. */
function editor(start = base, first?: Pick<Change, 'commands' | 'patches'>) {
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
    move(id: string, x: number, scale?: number[]) {
      const { props } = doc.entities[id]!;
      const path = ['entities', id, 'props'];
      const patches: Patch[] = [{ op: 'replace', path: [...path, 'pose'], value: at(x) }];
      const inverse: Patch[] = [{ op: 'replace', path: [...path, 'pose'], value: props.pose }];
      if (scale) {
        const at = [...path, 'scale'];
        patches.push({ op: props.scale ? 'replace' : 'add', path: at, value: scale });
        inverse.unshift(props.scale ? { op: 'replace', path: at, value: props.scale } : { op: 'remove', path: at });
      }
      thingChange('entity.transform', { entityId: id, pose: at(x), ...(scale ? { scale } : {}) }, patches, inverse);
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

const manifest = {
  overrides: { aliases: {}, retired: [] },
  controls: [
    ['world.gravity', 'global'],
    ['tuning.floor', 'global'],
    ['enemy.speed', 'instance'],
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
function switched({ rebased, switchPatches, report }: ReapplyResult) {
  const commands: EditorCommand[] = [
    { op: 'invoke', command: 'build.switch', args: { from: report.fromBuildId, to: report.toBuildId } },
  ];
  for (const { kind, entityId, ...args } of Object.values(rebased.entityOps))
    commands.push({ op: 'invoke', command: `entity.${kind}`, args: { entityId, ...args } });
  for (const { controlId: control, targetId, value } of Object.values(rebased.entries))
    commands.push({ op: 'set', control, targets: targetId === 'global' ? 'global' : [targetId], value });
  return { commands, patches: switchPatches };
}

/** The editor of a game whose releases write the edits into its files, and whose builds are made from those. */
function game(sceneryFile: boolean) {
  /** A thing of the scenery file has its id there as its item's, and one of its own in the build. */
  const built = ({ entities, ...doc }: DesignDoc): DesignDoc => ({
    ...doc,
    entities: Object.fromEntries(
      Object.values(entities).map((entity) => {
        if (!sceneryFile || !entity.prefab.startsWith('scenery:') || entity.props.sceneryItemId)
          return [entity.id, entity];
        const id = entity.id.replace('e_0', 'e_7');
        return [id, { ...entity, id, props: { ...entity.props, sceneryItemId: entity.id } }];
      }),
    ),
  });
  let files = base;
  let from = built(files);
  let released: Parameters<typeof reapply>[0]['released'];
  let edit = editor(from);
  return {
    edit: () => edit,
    release() {
      released = edit.edits();
      files = edit.shipped();
    },
    build() {
      const to = built(files);
      const buildId = ids.build;
      const workingSet = edit.edits();
      const result = reapply({
        from: { buildId, baseDoc: from, manifest },
        to: { buildId, baseDoc: to, manifest },
        workingSet,
        released,
        targetControls: [],
      });
      from = to;
      edit = editor(from, switched(result));
    },
  };
}

/** The design without the names its things have in one build, and without values that are their control's default. */
function design({ globals, entities }: DesignDoc) {
  return {
    globals: Object.fromEntries(Object.entries(globals).filter(([, value]) => value !== 1)),
    things: Object.values(entities)
      .map(({ id, prefab, level, props: { sceneryItemId, ...props } }) => ({
        ...{ id: sceneryItemId ?? id, prefab, level },
        props,
      }))
      .sort((left, right) => String(left.id).localeCompare(String(right.id))),
  };
}

describe('what the editor shows is what ships', () => {
  const x = fc.integer({ min: 2, max: 6 });
  const which = fc.nat({ max: 50 });
  type Step = (world: ReturnType<typeof game>, count: number) => void;
  const pick = ({ entities }: DesignDoc, n: number, prefab = '') => {
    const ids = Object.keys(entities).filter((id) => entities[id]!.prefab.startsWith(prefab));
    return ids[n % ids.length];
  };
  const changes: fc.WeightedArbitrary<Step>[] = [
    { weight: 6, arbitrary: fc.constant((world) => world.edit().undo()) },
    { weight: 3, arbitrary: fc.constant((world) => world.edit().redo()) },
    {
      weight: 3,
      arbitrary: fc.tuple(fc.constantFrom('goblin', 'scenery:tree'), x).map(([prefab, to]): Step => {
        const props = prefab === 'goblin' ? { pose: at(to), 'enemy.speed': 1 } : { pose: at(to) };
        return (world, count) =>
          world
            .edit()
            .place(thing(`e_01BX5ZZKBKACTAV9WEVGEMMX${String(count).padStart(2, '0')}`, prefab, props, 'creator'));
      }),
    },
    {
      weight: 3,
      arbitrary: which.map((n): Step => (world) => {
        const id = pick(world.edit().shown(), n);
        if (id) world.edit().remove(id);
      }),
    },
    {
      weight: 3,
      arbitrary: fc
        .tuple(which, x, fc.option(fc.constant([2, 2, 2]), { nil: undefined }))
        .map(([n, to, scale]): Step => (world) => {
          const id = pick(world.edit().shown(), n);
          if (id) world.edit().move(id, to, scale);
        }),
    },
    {
      weight: 2,
      arbitrary: fc
        .tuple(fc.constantFrom('world.gravity', 'tuning.floor'), x, fc.constantFrom('now', 'before inverse commands'))
        .map(
          ([control, value, saved]): Step =>
            (world) =>
              world.edit().set(control, value, undefined, saved as 'now'),
        ),
    },
    {
      weight: 2,
      arbitrary: fc.tuple(which, x).map(([n, value]): Step => (world) => {
        const id = pick(world.edit().shown(), n, 'goblin');
        if (id) world.edit().set('enemy.speed', value, id);
      }),
    },
  ];

  it('after any changes, undone and redone in any order', () => {
    fc.assert(
      fc.property(fc.array(fc.oneof(...changes), { minLength: 1, maxLength: 30 }), (steps) => {
        const world = game(false);
        steps.forEach((step, count) => {
          step(world, count);
          expect(world.edit().shipped()).toEqual(world.edit().shown());
        });
        const { txs, shown } = world.edit();
        const chain = [{ branch: branch(ids.branch, txs.length), txs }];
        expect(replay({ baseDoc: base, chain, buildId: ids.build }).doc).toEqual(shown());
      }),
      { numRuns: 300 },
    );
  });

  it('and a build made from the game’s files after any release leaves it as it is', () => {
    const builds: fc.WeightedArbitrary<Step>[] = [
      { weight: 2, arbitrary: fc.constant((world) => world.release()) },
      {
        weight: 2,
        arbitrary: fc.constant((world) => {
          const before = design(world.edit().shown());
          world.build();
          expect(design(world.edit().shown())).toEqual(before);
        }),
      },
    ];
    fc.assert(
      fc.property(
        fc.array(fc.oneof(...changes, ...builds), { minLength: 1, maxLength: 30 }),
        fc.boolean(),
        (steps, sceneryFile) => {
          const world = game(sceneryFile);
          steps.forEach((step, count) => {
            step(world, count);
            expect(world.edit().shipped()).toEqual(world.edit().shown());
          });
        },
      ),
      { numRuns: 300 },
    );
  });
});

describe('an undo', () => {
  const speed = `enemy.speed@${goblin}` as OverrideKey;

  it('that brings a thing back keeps the edits it had apart, so each can still be taken back', () => {
    const edit = editor();
    edit.set('enemy.speed', 4, goblin);
    edit.move(goblin, 5);
    const before = edit.edits();
    edit.remove(goblin);
    expect(edit.edits().entityOps[goblin]).toMatchObject({ kind: 'delete' });
    edit.undo();

    expect(edit.edits()).toEqual({ ...before, headRev: 4 });
    expect(edit.edits().entries[speed]).toMatchObject({ value: 4, baseValueAtEdit: 1 });
  });

  it.each(['now', 'before inverse commands'] as const)('leaves no edit behind, saved as %s', (saved) => {
    const edit = editor();
    edit.set('world.gravity', 3, undefined, saved);
    edit.move(oak, 4, [2, 2, 2]);
    edit.undo();
    edit.undo();

    expect(edit.edits()).toMatchObject({ entries: {}, entityOps: {} });
  });
});

it('ships what a merge took over, as the editor shows it', () => {
  const landed = transaction(
    1,
    [{ op: 'invoke', command: 'merge.land', args: { mergeId: 'merge-1' } }],
    [
      { op: 'replace', path: ['globals', 'world.gravity'], value: 3 },
      { op: 'remove', path: ['entities', oak] },
    ],
  );
  const input = { gameId: ids.game, branchId: ids.branch, buildId: ids.build, baseDoc: base, txs: [landed] };

  expect(fold(base, reduce(input)).doc).toEqual(apply(base, landed.patches));
});

it('takes a change made on an earlier build from its commands, because its patches fit another design', () => {
  const tx = {
    ...transaction(
      1,
      [{ op: 'set', control: 'enemy.speed', targets: [goblin], value: 4 }],
      [
        {
          op: 'replace',
          path: ['entities', goblin],
          value: thing(goblin, 'goblin', { pose: at(9), 'enemy.speed': 4 }),
        },
      ],
    ),
    baseBuildId: 'build_01BX5ZZKBKACTAV9WEVGEMMVRZ',
  };
  const input = { gameId: ids.game, branchId: ids.branch, buildId: ids.build, baseDoc: base, txs: [tx] };

  expect(fold(base, reduce(input)).doc.entities[goblin]!.props).toEqual({ pose: at(1), 'enemy.speed': 4 });
});

describe('on a new build', () => {
  const move = (x: number) => ({
    ...{ kind: 'create' as const, entityId: goblin, parent: 'main', prefab: 'goblin', txId: ids.tx },
    props: { pose: at(x), 'enemy.speed': 1 },
  });
  const into = (to: DesignDoc, entityOps: Edits['entityOps'], more: Partial<Parameters<typeof reapply>[0]> = {}) => {
    const buildId = ids.build;
    const edits = { gameId: ids.game, branchId: ids.branch, buildId, headRev: 1, entries: {}, entityOps };
    return reapply({
      from: { buildId, baseDoc: base, manifest },
      to: { buildId, baseDoc: to, manifest },
      workingSet: edits,
      targetControls: [],
      ...more,
    }).rebased;
  };

  it('a moved thing stays where he put it, with the values the build gave it', () => {
    const props = { pose: at(2), 'enemy.speed': 3, 'enemy.health': 9 };
    const next = { ...base, entities: { ...base.entities, [goblin]: thing(goblin, 'goblin', props) } };

    expect(into(next, { [goblin]: move(5) }).entityOps).toEqual({
      [goblin]: { ...move(5), props: { ...props, pose: at(5) } },
    });
  });

  it('a moved thing stays out when the build removed it', () => {
    expect(into({ ...base, entities: { [oak]: base.entities[oak]! } }, { [goblin]: move(5) }).entityOps).toEqual({});
  });

  it('a placed thing stays in a game that has no things of its own', () => {
    const empty = { ...base, entities: {} };
    const from = { buildId: ids.build, baseDoc: empty, manifest };

    expect(into(empty, { [goblin]: move(5) }, { from }).entityOps).toEqual({ [goblin]: move(5) });
  });

  it('a value it no longer allows waits for a choice, and until then the build’s own ships', () => {
    const edit = editor();
    edit.set('world.gravity', 15);
    edit.set('enemy.speed', 15, goblin);
    const [gravity, ...others] = manifest.controls!;
    const narrow = { ...gravity, widget: { kind: 'slider', min: 0, max: 10 } };
    const to = { buildId: ids.build, baseDoc: base, manifest: { ...manifest, controls: [narrow, ...others] } };
    const from = { buildId: ids.build, baseDoc: base, manifest };
    const next = editor(
      base,
      switched(reapply({ from, to: to as typeof from, workingSet: edit.edits(), targetControls: [] })),
    );

    expect(next.shown().globals['world.gravity']).toBe(9.8);
    expect(next.shipped()).toEqual(next.shown());
    expect(next.edits().entries).toMatchObject({
      'world.gravity@global': { value: 15, status: 'needs_choice' },
      [`enemy.speed@${goblin}`]: { value: 15, status: 'carried' },
    });
    next.set('world.gravity', 7);
    expect(next.shipped().globals['world.gravity']).toBe(7);
    next.undo();
    expect(next.shipped()).toEqual(next.shown());
  });

  it('a value taken back after a release stays taken back, unless the build’s own job was to change it', () => {
    const edit = editor();
    edit.set('world.gravity', 4);
    const released = edit.edits();
    const next = { ...base, globals: { 'world.gravity': 4 } };

    expect(Object.values(into(next, {}, { released }).entries)).toMatchObject([{ value: 9.8, baseValueAtEdit: 4 }]);
    expect(into(next, {}, { released, targetControls: ['world.gravity'] }).entries).toEqual({});
  });
});
