import { isDeepStrictEqual } from 'node:util';

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { DesignDoc, Entity, OverrideKey, Transaction } from '@ogm/contracts';

import type { Edits } from '../src/fold.js';
import { apply, fold, reapply, reduce, replay } from '../src/index.js';
import { at, base, design, editor, game, goblin, manifest, oak, switched, thing } from './editor-game.js';
import { branch, ids, transaction } from './helpers.js';

/** What may happen next, and how often. `n` picks a thing and `x` is the new place or value. */
const changes = { undo: 6, redo: 3, monster: 2, tree: 2, remove: 3, move: 2, grow: 1, turn: 1 };
const values = { gravity: 1, floor: 1, speed: 1, depth: 1, parallax: 1 };
const steps = (kinds: Record<string, number>) =>
  fc.array(
    fc.record({
      kind: fc.oneof(...Object.entries(kinds).map(([kind, weight]) => ({ weight, arbitrary: fc.constant(kind) }))),
      n: fc.nat({ max: 50 }),
      x: fc.integer({ min: 2, max: 6 }),
    }),
    { minLength: 1, maxLength: 30, size: 'max' },
  );

type Step = { kind: string; n: number; x: number };
type Pose = { position: number[] };
function take(edit: ReturnType<typeof editor>, { kind, n, x }: Step, count: number) {
  const pick = (prefab: string) => {
    const things = Object.values(edit.shown().entities).filter((entity) => entity.prefab.startsWith(prefab));
    return things[n % things.length]?.id;
  };
  const [any, monster, scenery] = [pick(''), pick('goblin'), pick('scenery:')];
  const id = `e_01BX5ZZKBKACTAV9WEVGEMMX${String(count).padStart(2, '0')}`;
  // It never moves to where it is, because that is no change.
  const to = any && (edit.shown().entities[any]!.props.pose as Pose).position[0] === x ? x + 0.5 : x;
  if (kind === 'undo') edit.undo();
  if (kind === 'redo') edit.redo();
  if (kind === 'monster') edit.place(thing(id, 'goblin', { pose: at(x), 'enemy.speed': 1 }, 'creator'));
  if (kind === 'tree') edit.place(thing(id, 'scenery:tree', { pose: at(x) }, 'creator'));
  if (kind === 'remove' && any) edit.remove(any);
  if (kind === 'move' && any) edit.move(any, to);
  if (kind === 'grow' && any) edit.move(any, to, { scale: [2, 2, 2] });
  if (kind === 'turn' && any) edit.move(any, to, { turn: 90 });
  if (kind === 'gravity') edit.set('world.gravity', x, undefined, n % 2 ? 'now' : 'before inverse commands');
  if (kind === 'floor') edit.set('tuning.floor', x);
  if (kind === 'speed' && monster) edit.set('enemy.speed', x, monster);
  if (kind === 'depth' && scenery) edit.set('scenery.depth', x, scenery);
  if (kind === 'parallax' && scenery) edit.set('scenery.parallax', x, scenery);
}

/** Everything the editor shows, by name: a value of the game, a thing, its place, its depth, and each value it has. */
function shownIn(doc: DesignDoc): Map<string, unknown> {
  const { globals, things } = design(doc);
  const shown = new Map(Object.entries(globals));
  for (const { id, prefab, level, props } of things) {
    const { pose, scale, ...values } = props as Entity['props'];
    const { position, ...turn } = pose as Pose;
    shown
      .set(id, [prefab, level])
      .set(`${id} place`, [position.slice(0, 2), turn, scale])
      .set(`${id} depth`, position[2]);
    for (const [control, value] of Object.entries(values)) shown.set(`${id} ${control}`, value);
  }
  return shown;
}

/** Takes the steps in a game with releases and builds, and looks after each build at everything the editor shows. */
function play(all: Step[], sceneryFile: boolean, saysItsRelease = true) {
  const world = game(sceneryFile, saysItsRelease);
  const shown = () => shownIn(world.edit().shown());
  /** When he last changed something, where the editor still shows it that way. */
  const his = new Map<string, number>();
  /** The present build: when it came, and when the files it was made from were written. */
  let present = { arrived: 0, step: 0 };
  /** What the editor showed when the present build came and at each of its releases, the newest first. */
  let seen = [{ shown: shown(), his: new Map(his) }];

  const look = (before: Map<string, unknown>, { from, known }: NonNullable<ReturnType<typeof world.build>>) => {
    const [files, after] = [shownIn(from.doc), shown()];
    // Nothing is placed on a level that a build has no longer, unless he emptied it himself.
    const levelGone = Object.keys(from.doc.entities).length === 0;
    /** When he last changed it, not counting what he took back before the next release or build. */
    const changed = (name: string) => {
      const other = seen.findIndex((then) => !isDeepStrictEqual(then.shown.get(name), before.get(name)));
      return (other === 0 ? his : seen.at(other < 0 ? -1 : other - 1)!.his).get(name) ?? -1;
    };
    const onThis = (name: string) => changed(name) > present.arrived;
    const newer = from.step >= present.step;
    for (const name of new Set([...before.keys(), ...files.keys(), ...after.keys()])) {
      const thing = name.split(' ')[0]!;
      const [was, inFiles, now] = [before.get(name), files.get(name), after.get(name)];
      const touched = [...his.keys()].filter((other) => other.startsWith(thing));
      const allowed = [was, inFiles];
      // The files have it as he left it, or as the chat changed it since. What he moved and put back by hand is his, and
      // where the build does not say what it was made from, so is everything he ever changed.
      if (touched.every((other) => changed(other) <= from.step)) {
        const leftAlone = known && touched.every((other) => his.get(other)! <= from.step);
        if (leftAlone || !touched.length || !from.chat.has(thing)) allowed.shift();
      }
      // They do not have his change, so it stays. Files that are older than those of the present build may take away
      // what that build had already. A thing that they do not have stays if he placed it, or moved it on this build.
      else if (changed(name) > from.step && (newer || onThis(name))) {
        const placed = newer ? changed(thing) > from.step : onThis(thing) || onThis(`${thing} place`);
        if (files.has(thing) || (placed && (known || !levelGone))) allowed.pop();
      }
      expect(allowed, name).toContainEqual(now);
    }
    for (const name of [...his.keys()]) {
      if (isDeepStrictEqual(before.get(name), after.get(name))) his.set(name, changed(name));
      else his.delete(name);
    }
  };

  all.forEach((step, index) => {
    const count = index + 1;
    const before = shown();
    // Only the things of a scenery file have these to set.
    if (sceneryFile || !['depth', 'parallax'].includes(step.kind)) take(world.edit(), step, count);
    const after = shown();
    for (const name of new Set([...before.keys(), ...after.keys()]))
      if (!isDeepStrictEqual(before.get(name), after.get(name))) his.set(name, count);

    if ((step.kind === 'release' && world.release(count)) || (step.kind === 'refused' && world.release(count, false)))
      seen.unshift({ shown: after, his: new Map(his) });
    if (step.kind === 'rollback') world.rollback(step.n);
    if (step.kind === 'chat') world.chat(step);
    if (step.kind === 'start') world.start();
    const made = step.kind === 'build' ? world.build() : step.kind === 'arrive' ? world.build(step.n) : undefined;
    if (made) {
      look(after, made);
      present = { arrived: count, step: made.from.step };
      seen = [{ shown: shown(), his: new Map(his) }];
    }
    expect(world.edit().shipped()).toEqual(world.edit().shown());
  });
}

describe('what the editor shows is what ships', () => {
  it('after any changes, undone and redone in any order', () => {
    fc.assert(
      fc.property(steps({ ...changes, ...values }), (all) => {
        const edit = editor();
        all.forEach((step, count) => {
          take(edit, step, count);
          expect(edit.shipped()).toEqual(edit.shown());
        });
        const chain = [{ branch: branch(ids.branch, edit.txs.length), txs: edit.txs }];
        expect(replay({ baseDoc: base, chain, buildId: ids.build }).doc).toEqual(edit.shown());
      }),
      { numRuns: 100 },
    );
  }, 30_000);

  it('and a build made from the game’s files leaves it so, with what the chat changed', () => {
    const files = { release: 4, chat: 2, build: 4 };
    fc.assert(fc.property(steps({ ...changes, ...values, ...files }), fc.boolean(), play), { numRuns: 100 });
  }, 30_000);

  it('also with builds on their way, refused releases and rollbacks, in any order', () => {
    const files = { release: 5, refused: 1, rollback: 2, chat: 2, start: 3, arrive: 3, build: 3 };
    fc.assert(fc.property(steps({ ...changes, ...values, ...files }), fc.boolean(), fc.boolean(), play), {
      numRuns: 100,
    });
  }, 30_000);

  it.each(Object.keys({ ...changes, ...values }))('also when this is taken back after a release: %s', (kind) => {
    for (const after of [['undo'], ['undo', 'redo'], ['undo', 'release', 'redo'], ['undo', 'redo', 'undo']])
      for (const first of ['tree', 'monster', 'floor'])
        for (const n of [0, 1, 2])
          for (const sceneryFile of [true, false]) {
            const kinds = [first, kind, 'release', ...after, 'build', 'release', 'build'];
            play(
              kinds.map((name, index) => ({ kind: name, n, x: index + 2 })),
              sceneryFile,
            );
          }
  });
});

it('keeps what was placed since in a game he had emptied, published and then brought back', () => {
  const kinds = ['remove', 'remove', 'release', 'undo', 'monster', 'build'];
  for (const sceneryFile of [true, false])
    play(
      kinds.map((kind, index) => ({ kind, n: 0, x: index + 2 })),
      sceneryFile,
    );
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
    edit.move(oak, 4, { scale: [2, 2, 2] });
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
  type More = { from?: DesignDoc; releases?: Edits[]; targetControls?: string[] };
  const into = (to: DesignDoc, entityOps: Edits['entityOps'], more: More = {}) => {
    const { from: baseDoc = base, releases = [], targetControls = [] } = more;
    const from = { buildId: ids.build, baseDoc, manifest };
    return reapply({
      from,
      to: { ...from, baseDoc: to },
      workingSet: {
        ...{ gameId: ids.game, branchId: ids.branch, buildId: ids.build, headRev: 1 },
        ...{ entries: {}, entityOps },
      },
      earlier: { edits: releases, source: releases.length ? 0 : undefined },
      targetControls,
    }).rebased;
  };

  it('a moved thing stays where he put it, with the values the build gave it', () => {
    const props = { pose: at(2), 'enemy.speed': 3, 'enemy.health': 9 };
    const next = { ...base, entities: { ...base.entities, [goblin]: thing(goblin, 'goblin', props) } };

    expect(into(next, { [goblin]: move(5) }).entityOps).toEqual({
      [goblin]: { ...move(5), props: { ...props, pose: at(5) } },
    });
  });

  it('a thing that is as he published it follows a build that changed it, and one he changed since does not', () => {
    const releases = [{ entries: {}, entityOps: { [goblin]: move(5) } }];
    const next = { ...base, entities: { ...base.entities, [goblin]: thing(goblin, 'goblin', { pose: at(7) }) } };

    expect(into(next, { [goblin]: move(5) }, { releases }).entityOps).toEqual({});
    expect(into(next, { [goblin]: move(6) }, { releases }).entityOps[goblin]).toMatchObject({ props: { pose: at(6) } });
    expect(into(next, {}, { releases }).entityOps[goblin]).toMatchObject({ props: { pose: at(1) } });
  });

  it('a placed thing that was reset after a release stays away', () => {
    const id = 'e_01BX5ZZKBKACTAV9WEVGEMMX01';
    const placed = { ...move(5), entityId: id };
    const next = { ...base, entities: { ...base.entities, [id]: thing(id, 'goblin', placed.props) } };
    const releases = [{ entries: {}, entityOps: { [id]: placed } }];

    expect(into(next, {}, { releases }).entityOps).toMatchObject({ [id]: { kind: 'delete' } });
  });

  it('a moved thing stays out when the build removed it', () => {
    expect(into({ ...base, entities: { [oak]: base.entities[oak]! } }, { [goblin]: move(5) }).entityOps).toEqual({});
  });

  it('a placed thing stays in a game that has no things of its own', () => {
    const empty = { ...base, entities: {} };

    expect(into(empty, { [goblin]: move(5) }, { from: empty }).entityOps).toEqual({ [goblin]: move(5) });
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
    const releases = [edit.edits()];
    const next = { ...base, globals: { 'world.gravity': 4 } };

    expect(Object.values(into(next, {}, { releases }).entries)).toMatchObject([{ value: 9.8, baseValueAtEdit: 4 }]);
    expect(into(next, {}, { releases, targetControls: ['world.gravity'] }).entries).toEqual({});
  });
});
