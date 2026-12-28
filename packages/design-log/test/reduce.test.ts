import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { EditorCommand } from '@ogm/contracts';

import { canonical } from '../src/canonical.js';
import { fold } from '../src/fold.js';
import { InvalidLogError, reduce } from '../src/reduce.js';
import { baseDoc, ids, setTx, transaction } from './helpers.js';

function reduceCommands(commands: Array<{ rev: number; command: EditorCommand }>) {
  return reduce({
    gameId: ids.game,
    branchId: ids.branch,
    buildId: ids.build,
    baseDoc: baseDoc(),
    txs: commands.map(({ rev, command }) => transaction(rev, [command], [])),
  });
}

describe('reduce', () => {
  it('retains a backdrop restored by undo', () => {
    const original = {
      assetId: 'forest',
      landscape: { fit: 'cover', anchor: [0.5, 0.5] },
      portrait: { fit: 'cover', anchor: [0.5, 0.5] },
    };
    const result = reduce({
      gameId: ids.game,
      branchId: ids.branch,
      buildId: ids.build,
      baseDoc: baseDoc(),
      txs: [
        transaction(
          1,
          [{ op: 'set', control: 'scenery.backdrop', targets: 'global', value: { ...original, assetId: 'clearing' } }],
          [],
        ),
        transaction(2, [], [{ op: 'replace', path: ['globals', 'scenery.backdrop'], value: original }]),
      ],
    });
    expect(result.entries['scenery.backdrop@global']).toMatchObject({ value: original });
  });
  it('keeps the last write and the original base value', () => {
    const result = reduce({
      gameId: ids.game,
      branchId: ids.branch,
      buildId: ids.build,
      baseDoc: baseDoc(),
      txs: [setTx(7, 'latest'), setTx(2, 'earlier')],
    });
    expect(result.entries[`door.locked@${ids.entity}`]).toMatchObject({
      value: 'latest',
      baseValueAtEdit: false,
      rev: 7,
      status: 'carried',
    });
    expect(result.headRev).toBe(7);
  });

  it('removes reset overrides', () => {
    const result = reduceCommands([
      { rev: 1, command: { op: 'set', control: 'door.locked', targets: [ids.entity], value: true } },
      { rev: 2, command: { op: 'reset', control: 'door.locked', targets: [ids.entity] } },
    ]);
    expect(result.entries).toEqual({});
  });

  it('turns entity create/delete invokes into a delete tombstone', () => {
    const created = 'e_01BX5ZZKBKACTAV9WEVGEMMVRZ';
    const result = reduceCommands([
      {
        rev: 1,
        command: {
          op: 'invoke',
          command: 'entity.create',
          args: { entityId: created, parent: 'level_1', prefab: 'key', props: { color: 'gold' } },
        },
      },
      { rev: 2, command: { op: 'invoke', command: 'entity.delete', args: { entityId: created } } },
    ]);
    expect(result.entityOps).toEqual({
      [created]: { kind: 'delete', entityId: created, txId: result.entityOps[created]?.txId },
    });
  });

  it('retains a created entity’s latest pose when reducing its transform', () => {
    const created = 'e_01BX5ZZKBKACTAV9WEVGEMMVRZ';
    const pose = { position: [4, 0, 3], rotationY: 90 };
    const result = reduceCommands([
      {
        rev: 1,
        command: {
          op: 'invoke',
          command: 'entity.create',
          args: { entityId: created, parent: 'main', prefab: 'scenery:tree', props: { pose: { position: [0, 0, 0] } } },
        },
      },
      { rev: 2, command: { op: 'invoke', command: 'entity.transform', args: { entityId: created, pose } } },
    ]);
    expect(result.entityOps[created]).toMatchObject({ kind: 'create', props: { pose } });
  });

  it('retains scale during a scenery transform and its undo', () => {
    const created = 'e_01BX5ZZKBKACTAV9WEVGEMMVRZ';
    const pose = { position: [0, 0, 0], rotationY: 90 };
    const txs = [
      transaction(
        1,
        [
          {
            op: 'invoke',
            command: 'entity.create',
            args: { entityId: created, parent: 'main', prefab: 'scenery:tree', props: { pose } },
          },
        ],
        [],
      ),
      transaction(
        2,
        [{ op: 'invoke', command: 'entity.transform', args: { entityId: created, pose, scale: [2, 2, 2] } }],
        [],
      ),
    ];
    const input = { gameId: ids.game, branchId: ids.branch, buildId: ids.build, baseDoc: baseDoc(), txs };
    expect(reduce(input).entityOps[created]).toMatchObject({ props: { scale: [2, 2, 2] } });
    txs.push(transaction(3, [], [{ op: 'remove', path: ['entities', created, 'props', 'scale'] }]));
    expect(reduce(input).entityOps[created]).not.toHaveProperty('props.scale');
  });

  it('retains a moved scenery entity originating in the base design', () => {
    const base = baseDoc();
    base.entities[ids.entity] = { ...base.entities[ids.entity]!, prefab: 'scenery:tree' };
    const pose = { position: [3, 0, 4] };
    const result = reduce({
      gameId: ids.game,
      branchId: ids.branch,
      buildId: ids.build,
      baseDoc: base,
      txs: [transaction(1, [{ op: 'invoke', command: 'entity.transform', args: { entityId: ids.entity, pose } }], [])],
    });
    expect(result.entityOps[ids.entity]).toMatchObject({ kind: 'create', props: { pose } });
  });

  /* An override that stays after Undo would hide what an agent changes in that thing later. */
  it('names a thing of the build and leaves nothing behind when that is undone', () => {
    const path = ['entities', ids.entity, 'props'];
    const base = baseDoc();
    const thing = { name: 'Gate' };
    const data = { health: 12 };
    const txs = [
      transaction(
        1,
        [{ op: 'invoke', command: 'entity.transform', args: { entityId: ids.entity, thing, data } }],
        [
          { op: 'add', path: [...path, 'thing'], value: thing },
          { op: 'add', path: [...path, 'data'], value: data },
        ],
      ),
    ];
    const input = { gameId: ids.game, branchId: ids.branch, buildId: ids.build, baseDoc: base, txs };
    /* The thing itself holds them, not an entry of a control that no build declares: a new build would drop that. */
    expect(reduce(input)).toMatchObject({ entries: {}, entityOps: { [ids.entity]: { props: { thing, data } } } });
    const commandOnly = reduce({ ...input, txs: [{ ...txs[0]!, patches: [] }] });
    expect(commandOnly.entityOps[ids.entity]).toMatchObject({ props: { thing, data } });
    const named = fold(base, reduce(input)).doc.entities[ids.entity]!;
    expect(named.props).toEqual({ ...base.entities[ids.entity]!.props, thing, data });
    txs.push(
      transaction(
        2,
        [],
        [
          { op: 'remove', path: [...path, 'data'] },
          { op: 'remove', path: [...path, 'thing'] },
        ],
      ),
    );
    const undone = reduce(input);
    expect(undone.entityOps).toEqual({});
    expect(undone.entries).toEqual({});
    expect(fold(base, undone).doc).toEqual(base);
  });

  it('restores a moved base scenery entity after undoing its deletion', () => {
    const base = baseDoc();
    base.entities[ids.entity] = { ...base.entities[ids.entity]!, prefab: 'scenery:tree' };
    const restored = { ...base.entities[ids.entity]!, props: { pose: { position: [5, 0, 0] } } };
    const txs = [
      transaction(1, [{ op: 'invoke', command: 'entity.delete', args: { entityId: ids.entity } }], []),
      transaction(2, [], [{ op: 'add', path: ['entities', ids.entity], value: restored }]),
    ];
    const result = reduce({ gameId: ids.game, branchId: ids.branch, buildId: ids.build, baseDoc: base, txs });
    expect(result.entityOps[ids.entity]).toMatchObject({ kind: 'create', props: restored.props });
  });

  it('preserves an undone scenery move and placement when reducing patch-only undo transactions', () => {
    const created = 'e_01BX5ZZKBKACTAV9WEVGEMMVRZ';
    const original = { position: [1, 0, 0] };
    const txs = [
      transaction(
        1,
        [
          {
            op: 'invoke',
            command: 'entity.create',
            args: { entityId: created, parent: 'main', prefab: 'scenery:tree', props: { pose: original } },
          },
        ],
        [],
      ),
      transaction(
        2,
        [{ op: 'invoke', command: 'entity.transform', args: { entityId: created, pose: { position: [4, 0, 0] } } }],
        [],
      ),
      transaction(3, [], [{ op: 'replace', path: ['entities', created, 'props', 'pose'], value: original }]),
    ];
    const input = { gameId: ids.game, branchId: ids.branch, buildId: ids.build, baseDoc: baseDoc(), txs };
    expect(reduce(input).entityOps[created]).toMatchObject({ kind: 'create', props: { pose: original } });
    txs.push(transaction(4, [], [{ op: 'remove', path: ['entities', created] }]));
    expect(reduce(input).entityOps[created]).toMatchObject({ kind: 'delete' });
  });

  it('retains the restored scenery light after undo', () => {
    const txs = [
      transaction(1, [{ op: 'set', control: 'scenery.lighting', targets: 'global', value: 'night' }], []),
      transaction(2, [], [{ op: 'replace', path: ['globals', 'scenery.lighting'], value: 'warm-forest' }]),
    ];
    const result = reduce({ gameId: ids.game, branchId: ids.branch, buildId: ids.build, baseDoc: baseDoc(), txs });
    expect(result.entries['scenery.lighting@global']).toMatchObject({ value: 'warm-forest' });
  });

  it('retains restored scenery terrain after undo', () => {
    const original = [
      {
        id: 'old',
        kind: 'path',
        points: [
          [1, 0, 0],
          [2, 0, 0],
        ],
        width: 1,
      },
    ];
    const txs = [
      transaction(1, [{ op: 'set', control: 'scenery.terrain', targets: 'global', value: [] }], []),
      transaction(2, [], [{ op: 'replace', path: ['globals', 'scenery.terrain'], value: original }]),
    ];
    const result = reduce({ gameId: ids.game, branchId: ids.branch, buildId: ids.build, baseDoc: baseDoc(), txs });
    expect(result.entries['scenery.terrain@global']).toMatchObject({ value: original });
  });

  it('is independent of transaction and object insertion order', () => {
    fc.assert(
      fc.property(fc.array(fc.integer(), { minLength: 1, maxLength: 50 }), (values) => {
        const txs = values.map((value, index) => setTx(index + 1, value));
        const reverse = [...txs].reverse();
        const input = { gameId: ids.game, branchId: ids.branch, buildId: ids.build, baseDoc: baseDoc(), txs };
        expect(canonical(reduce(input))).toBe(canonical(reduce({ ...input, txs: reverse })));
      }),
      { numRuns: 200 },
    );
  });

  it('rejects foreign branches and duplicate revisions', () => {
    expect(() =>
      reduce({
        gameId: ids.game,
        branchId: ids.branch,
        buildId: ids.build,
        baseDoc: baseDoc(),
        txs: [setTx(1, true, ids.branchB)],
      }),
    ).toThrow(InvalidLogError);

    expect(() =>
      reduce({
        gameId: ids.game,
        branchId: ids.branch,
        buildId: ids.build,
        baseDoc: baseDoc(),
        txs: [setTx(1, true), setTx(1, false)],
      }),
    ).toThrow(InvalidLogError);
  });

  it('reduces 10,000 transactions over 2,000 entities well under the CI ceiling', () => {
    const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
    const suffix = (number: number) => {
      let encoded = '';
      do {
        encoded = alphabet[number % 32]! + encoded;
        number = Math.floor(number / 32);
      } while (number > 0);
      return encoded.padStart(4, '0');
    };
    const entityIds = Array.from({ length: 2_000 }, (_, index) => `${ids.entity.slice(0, -4)}${suffix(index)}`);
    const template = baseDoc().entities[ids.entity]!;
    const doc = {
      ...baseDoc(),
      entities: Object.fromEntries(entityIds.map((id) => [id, { ...template, id, props: { 'door.locked': false } }])),
    };
    const txs = Array.from({ length: 10_000 }, (_, index) =>
      transaction(
        index + 1,
        [{ op: 'set', control: 'door.locked', targets: [entityIds[index % entityIds.length]!], value: index }],
        [],
      ),
    );
    const started = performance.now();
    const result = reduce({ gameId: ids.game, branchId: ids.branch, buildId: ids.build, baseDoc: doc, txs });
    const elapsed = performance.now() - started;
    console.info(`reduce benchmark: ${elapsed.toFixed(1)} ms`);
    expect(result.headRev).toBe(10_000);
    expect(Object.keys(result.entries)).toHaveLength(2_000);
    expect(elapsed).toBeLessThan(500);
  });
});

it('resets entity membership while retaining unrelated property overrides', () => {
  const reset: EditorCommand = { op: 'invoke', command: 'entity.reset', args: { entityId: ids.entity } };
  const working = reduceCommands([
    { rev: 1, command: { op: 'set', control: 'door.locked', targets: [ids.entity], value: true } },
    { rev: 2, command: { op: 'invoke', command: 'entity.delete', args: { entityId: ids.entity } } },
    { rev: 3, command: reset },
  ]);
  expect(working.entityOps[ids.entity]).toBeUndefined();
  expect(working.entries[`door.locked@${ids.entity}`]?.value).toBe(true);
});

it('discards membership and associated overrides for a reset creator-added entity', () => {
  const id = 'e_01BX5ZZKBKACTAV9WEVGEMMVRZ';
  const working = reduceCommands([
    {
      rev: 1,
      command: {
        op: 'invoke',
        command: 'entity.create',
        args: { entityId: id, prefab: 'door', parent: 'level_1', props: {} },
      },
    },
    { rev: 2, command: { op: 'set', control: 'door.locked', targets: [id], value: true } },
    { rev: 3, command: { op: 'invoke', command: 'entity.reset', args: { entityId: id } } },
  ]);
  expect(working.entityOps[id]).toBeUndefined();
  expect(working.entries[`door.locked@${id}`]).toBeUndefined();
});

it('folds undo and redo of a membership reset without losing a separate override', () => {
  const commands: Array<{ rev: number; command: EditorCommand }> = [
    { rev: 1, command: { op: 'set', control: 'door.locked', targets: [ids.entity], value: true } },
    { rev: 2, command: { op: 'invoke', command: 'entity.delete', args: { entityId: ids.entity } } },
    { rev: 3, command: { op: 'invoke', command: 'entity.reset', args: { entityId: ids.entity } } },
    { rev: 4, command: { op: 'invoke', command: 'entity.delete', args: { entityId: ids.entity } } },
  ];
  expect(reduceCommands(commands).entityOps[ids.entity]?.kind).toBe('delete');
  commands.push({ rev: 5, command: { op: 'invoke', command: 'entity.reset', args: { entityId: ids.entity } } });
  const redone = reduceCommands(commands);
  expect(redone.entityOps[ids.entity]).toBeUndefined();
  expect(redone.entries[`door.locked@${ids.entity}`]?.value).toBe(true);
});
