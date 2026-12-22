import { isDeepStrictEqual } from 'node:util';

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { DesignDoc, Entity, OverrideKey } from '@ogm/contracts';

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

const noEdits: Edits = { entries: {}, entityOps: {} };

type Step = { kind: string; n: number; x: number };
type Pose = { position: number[] };
/** Returns the name of the value that it set, if it did, because that one may be as it was. */
function take(edit: ReturnType<typeof editor>, { kind, n, x }: Step, count: number): string | undefined {
  const pick = (prefab: string) => {
    const things = Object.values(edit.shown().entities).filter((entity) => entity.prefab.startsWith(prefab));
    return things[n % things.length]?.id;
  };
  const set = (control: string, id?: string, saved?: 'before inverse commands') => {
    edit.set(control, x, id, saved);
    if (!id) return control;
    return `${edit.shown().entities[id]!.props.sceneryItemId ?? id} ${control === 'scenery.depth' ? 'depth' : control}`;
  };
  const [any, monster, scenery] = [pick(''), pick('goblin'), pick('scenery:')];
  const id = `e_01BX5ZZKBKACTAV9WEVGEMMX${String(count).padStart(2, '0')}`;
  // It never moves to where it is, because that is no change.
  const to = any && (edit.shown().entities[any]!.props.pose as Pose).position[0] === x ? x + 0.5 : x;
  if (kind === 'undo') edit.undo();
  if (kind === 'redo') edit.redo();
  // One from the catalogue has no values of its own, but a copy has.
  if (kind === 'monster')
    edit.place(thing(id, 'goblin', { pose: at(x), ...(n % 2 ? { 'enemy.speed': 1 } : {}) }, 'creator'));
  if (kind === 'tree') edit.place(thing(id, 'scenery:tree', { pose: at(x) }, 'creator'));
  if (kind === 'remove' && any) edit.remove(any);
  if (kind === 'move' && any) edit.move(any, to);
  if (kind === 'grow' && any) edit.move(any, to, { scale: [2, 2, 2] });
  if (kind === 'turn' && any) edit.move(any, to, { turn: 90 });
  if (kind === 'gravity') return set('world.gravity', undefined, n % 2 ? undefined : 'before inverse commands');
  if (kind === 'floor') return set('tuning.floor');
  if (kind === 'speed' && monster) return set('enemy.speed', monster);
  if (kind === 'depth' && scenery) return set('scenery.depth', scenery);
  if (kind === 'parallax' && scenery) return set('scenery.parallax', scenery);
  return undefined;
}

/** Everything the editor shows, by name: a value of the game, a thing, its place, its depth, and each value it has. */
function shownIn(doc: DesignDoc): Map<string, unknown> {
  const { globals, things } = design(doc);
  const shown = new Map(Object.entries(globals));
  for (const { id, prefab, level, props } of things) {
    // A thing without a value of its own has the default.
    const defaults = prefab === 'goblin' ? { 'enemy.speed': 1 } : { 'scenery.parallax': 1 };
    const { pose, scale, ...values }: Entity['props'] = { ...defaults, ...props };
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
  /** Values that he once set to what they were. Nobody sees whether that made them his. */
  const either = new Set<string>();
  /** When the present build came, when the newest files that he had in any build were written, and if this has older ones. */
  let present = { arrived: 0, step: 0, older: false };
  /** What the editor showed when the present build came and at each of its releases, the newest first. */
  let seen = [{ shown: shown(), his: new Map(his) }];

  const look = (before: Map<string, unknown>, { from, known }: NonNullable<ReturnType<typeof world.build>>) => {
    const [files, after] = [shownIn(from.doc), shown()];
    // Nothing is placed on a level that a build has no longer, unless he emptied it himself.
    const levelGone = Object.keys(from.doc.entities).length === 0;
    /** When he last changed it, not counting what he took back before the next release or build. */
    const changed = (name: string) => {
      const [thing = '', what = 'thing'] = name.split(' ');
      // The values of a thing that he removed and brought back are not his by that. They are as the files have them.
      const follows = files.has(thing) && !['thing', 'place', 'depth'].includes(what);
      const same = ({ shown }: (typeof seen)[number]) =>
        isDeepStrictEqual(shown.get(name), before.get(name)) || (follows && !shown.has(thing));
      const other = seen.findIndex((then) => !same(then));
      return (other === 0 ? his : seen.at(other < 0 ? -1 : other - 1)!.his).get(name) ?? -1;
    };
    const onThis = (name: string) => changed(name) > present.arrived;
    const newer = from.step >= present.step;
    // On an older build he may see a thing otherwise than the files have it. If he moved it there and put it back, all of
    // it is his when he did so by hand, but not when he took it back.
    for (const [name, when] of present.older ? his : [])
      if (when > present.arrived && !onThis(name)) either.add(name.replace(/ place$/, ''));
    for (const name of new Set([...before.keys(), ...files.keys(), ...after.keys()])) {
      const thing = name.split(' ')[0]!;
      const [was, inFiles, now] = [before.get(name), files.get(name), after.get(name)];
      const touched = [...his.keys()].filter((other) => other.startsWith(thing));
      const allowed = [was, inFiles];
      const open = either.has(name) || either.has(thing);
      // The files have it as he left it, or as the chat changed it since. What he moved and put back by hand is his, and
      // where the build does not say what it was made from, so is everything he ever changed.
      if (!open && touched.every((other) => changed(other) <= from.step)) {
        const leftAlone = known && touched.every((other) => his.get(other)! <= from.step);
        if (leftAlone || !touched.length || !from.chat.has(thing)) allowed.shift();
      }
      // They do not have his change, so it stays. Files that are older than those of a build he had may take away what
      // that build had already. A thing that they do not have stays if he placed it, or moved it on this build.
      else if (!open && changed(name) > from.step && (newer || onThis(name))) {
        const placed = newer ? changed(thing) > from.step : onThis(thing) || onThis(`${thing} place`);
        if (files.has(thing) || (placed && (known || !levelGone))) allowed.pop();
      }
      expect(allowed, name).toContainEqual(now);
    }
    for (const name of [...his.keys()]) {
      const thing = name.split(' ')[0]!;
      // With a thing that the build took out, everything he had changed about it is gone.
      const gone = before.has(thing) && !after.has(thing);
      if (!gone && isDeepStrictEqual(before.get(name), after.get(name))) his.set(name, changed(name));
      else his.delete(name);
    }
  };

  all.forEach((step, index) => {
    const count = index + 1;
    const before = shown();
    // Only the things of a scenery file have these to set.
    const set = sceneryFile || !['depth', 'parallax'].includes(step.kind) ? take(world.edit(), step, count) : undefined;
    const after = shown();
    if (set && isDeepStrictEqual(before.get(set), after.get(set))) either.add(set);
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
      present = { arrived: count, step: Math.max(present.step, made.from.step), older: made.from.step < present.step };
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

/** Orders too rare for the random tests, which found them in long runs: `kind:n:x`. At `n` 3 the chat takes a thing out. */
it.each([
  ['a game he emptied, published and brought back', 'remove remove release undo monster build'],
  ['a thing removed, also by the chat, and a rollback', 'release remove chat start arrive rollback build'],
  ['a thing removed before a build that did not have it yet', 'start monster release remove arrive build'],
  ['the same, with a rollback', 'release monster start release undo arrive build release build'],
  ['a thing turned back, and once more on an older build', 'start turn release undo arrive move undo build'],
  ['a value taken back, and once more on an older build', 'start gravity release undo arrive gravity undo build'],
  ['a value taken back and published, on an older build', 'speed start release undo release arrive rollback build'],
  ['a value of a thing he placed, on a build from before', 'monster release start speed:1 release undo arrive build'],
  [
    'the same, on a build with it, one from before, and one with it',
    'monster release start speed:1 release undo build arrive build',
  ],
  ['a parallax taken back before an older build came', 'start parallax release start undo arrive arrive build'],
  ['a parallax taken back, and two builds with it', 'parallax release undo build start arrive build'],
  ['a parallax set to what it was, and undone', 'depth build parallax:0:5 build parallax:0:5 release undo build'],
  ['a depth he published, and the chat set another', 'depth release chat:5 build'],
  ['a depth of a thing he placed, over two builds', 'tree depth:1 build release build'],
  ['a depth taken back, and the chat took that thing out', 'grow:1 depth release undo chat:3 build'],
  ['a thing moved on a build, and one that is older than the thing', 'start monster release build move:2 arrive build'],
  ['two things brought back, one removed by the chat', 'remove remove undo build chat:33 build'],
  ['a thing moved before the chat took it out', 'move release chat:3 build monster build'],
  ['a thing put back by hand on an older build', 'start move:1:3 release build arrive move:1:4 move:1:2 build'],
  ['the same, after he published its depth', 'depth start release build arrive turn:1:2 move:1:2 build'],
])('stays right in a rare order: %s', (_name, order) => {
  const all = order.split(' ').map((step, index) => {
    const [kind, n = 0, x = 2 + (index % 5)] = step.split(':');
    return { kind: kind!, n: Number(n), x: Number(x) };
  });
  for (const sceneryFile of [true, false])
    for (const saysItsRelease of [true, false]) play(all, sceneryFile, saysItsRelease);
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

    const { entries, entityOps } = edit.edits();
    expect({ entries, entityOps }).toEqual(noEdits);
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

const move = (x: number) => ({
  ...{ kind: 'create' as const, entityId: goblin, parent: 'main', prefab: 'goblin', txId: ids.tx },
  props: { pose: at(x), 'enemy.speed': 1 },
});
/** The edits that the build came with, unless there were none, and those at its releases. */
type More = { from?: DesignDoc; arrived?: Edits; releases?: Edits[]; targetControls?: string[] };
const reapplied = (to: DesignDoc, entityOps: Edits['entityOps'], more: More = {}) => {
  const { from: baseDoc = base, arrived = noEdits, releases = [], targetControls = [] } = more;
  const from = { buildId: ids.build, baseDoc, manifest };
  return reapply({
    from,
    to: { ...from, baseDoc: to },
    workingSet: {
      ...{ gameId: ids.game, branchId: ids.branch, buildId: ids.build, headRev: 1 },
      ...{ entries: {}, entityOps },
    },
    earlier: { edits: [...releases, arrived], source: releases.length ? 0 : undefined },
    targetControls,
  });
};
const into = (...args: Parameters<typeof reapplied>) => reapplied(...args).rebased;

describe('things on a new build', () => {
  it('a moved thing stays where he put it, with the values the build gave it', () => {
    const props = { pose: at(2), 'enemy.speed': 3, 'enemy.health': 9 };
    const next = { ...base, entities: { ...base.entities, [goblin]: thing(goblin, 'goblin', props) } };

    // Also where he had moved it on an earlier build.
    for (const arrived of [noEdits, { ...noEdits, entityOps: { [goblin]: move(5) } }]) {
      const { entries, entityOps } = into(next, { [goblin]: move(5) }, { arrived });
      expect(entries).toEqual({});
      expect(entityOps).toEqual({ [goblin]: { ...move(5), props: { ...props, pose: at(5) } } });
    }
  });

  it('a thing that the build has where he put it takes no edit but that of its place', () => {
    const entityOps = { [goblin]: move(5) };
    const arrived = { ...noEdits, entityOps };
    const next = { ...base, entities: { ...base.entities, [goblin]: thing(goblin, 'goblin', move(5).props) } };

    expect(reapplied(next, entityOps, { arrived })).toMatchObject({ report: { carried: [], dropped: [] } });
  });

  it('a thing that is as he published it follows a build that changed it, and one he changed since does not', () => {
    const releases = [{ entries: {}, entityOps: { [goblin]: move(5) } }];
    const next = { ...base, entities: { ...base.entities, [goblin]: thing(goblin, 'goblin', { pose: at(7) }) } };

    expect(into(next, { [goblin]: move(5) }, { releases }).entityOps).toEqual({});
    expect(into(next, { [goblin]: move(6) }, { releases }).entityOps[goblin]).toMatchObject({ props: { pose: at(6) } });
    expect(into(next, {}, { releases }).entityOps[goblin]).toMatchObject({ props: { pose: at(1) } });
  });

  it('a thing put back by hand on an older build stays there, and one he takes back is as the files have it', () => {
    for (const byHand of [true, false]) {
      const world = game(false);
      world.start();
      world.edit().move(goblin, 5);
      world.release(1);
      world.build();
      world.build(0);
      world.edit().move(goblin, 6);
      if (byHand) world.edit().move(goblin, 1);
      else world.edit().undo();
      world.build();

      expect(world.edit().shown().entities[goblin]!.props.pose).toEqual(at(byHand ? 1 : 5));
    }
  });

  it('a placed thing that was reset after a release stays away', () => {
    const id = 'e_01BX5ZZKBKACTAV9WEVGEMMX01';
    const placed = { ...move(5), entityId: id };
    const next = { ...base, entities: { ...base.entities, [id]: thing(id, 'goblin', placed.props) } };
    const releases = [{ entries: {}, entityOps: { [id]: placed } }];

    expect(into(next, {}, { releases }).entityOps).toMatchObject({ [id]: { kind: 'delete' } });
  });

  it('a moved thing that he published stays out when the build removed it', () => {
    const next = { ...base, entities: { [oak]: base.entities[oak]! } };
    const releases = [{ entries: {}, entityOps: { [goblin]: move(5) } }];

    expect(into(next, { [goblin]: move(5) }, { releases }).entityOps).toEqual({});
    expect(into(next, { [goblin]: move(6) }, { releases }).entityOps).toEqual({});
  });

  it('a thing he removed needs no edit any more once a release has it so', () => {
    const removal = { [goblin]: { kind: 'delete' as const, entityId: goblin, txId: ids.tx } };
    const next = { ...base, entities: { [oak]: base.entities[oak]! } };

    expect(into(next, removal).entityOps).toEqual(removal);
    expect(into(next, removal, { releases: [{ entries: {}, entityOps: removal }] }).entityOps).toEqual({});
  });

  it('a placed thing stays in a game that has no things of its own', () => {
    const empty = { ...base, entities: {} };

    expect(into(empty, { [goblin]: move(5) }, { from: empty }).entityOps).toEqual({ [goblin]: move(5) });
  });
});

describe('values on a new build', () => {
  it('a value taken back on a thing that he placed is gone, and not set to the default', () => {
    const id = 'e_01BX5ZZKBKACTAV9WEVGEMMX01';
    const edit = editor();
    edit.place(thing(id, 'goblin', { pose: at(5) }, 'creator'));
    const placed = edit.edits();
    edit.set('enemy.speed', 4, id);

    const { entries, entityOps } = into(edit.shipped(), placed.entityOps, { releases: [edit.edits()] });
    expect(entries).toEqual({});
    expect(entityOps).toEqual(placed.entityOps);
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

  it('a value of a thing that he removed since is not reported as dropped', () => {
    const edit = editor();
    edit.set('enemy.speed', 4, goblin);
    const [releases, next] = [[edit.edits()], edit.shipped()];
    edit.remove(goblin);

    expect(reapplied(next, edit.edits().entityOps, { releases }).report.dropped).toEqual([]);
  });

  it('a value taken back after a release stays taken back, unless the chat has changed it', () => {
    const edit = editor();
    edit.set('world.gravity', 4);
    const releases = [edit.edits()];
    const next = { ...base, globals: { 'world.gravity': 4 } };

    expect(Object.values(into(next, {}, { releases }).entries)).toMatchObject([{ value: 9.8, baseValueAtEdit: 4 }]);
    expect(into(next, {}, { releases, targetControls: ['world.gravity'] }).entries).toEqual({});
    expect(into({ ...base, globals: { 'world.gravity': 6 } }, {}, { releases }).entries).toEqual({});
  });
});
