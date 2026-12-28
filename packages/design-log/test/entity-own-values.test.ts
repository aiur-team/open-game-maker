import { expect, it } from 'vitest';

import { fold } from '../src/fold.js';
import { reduce } from '../src/reduce.js';
import { baseDoc, ids, transaction } from './helpers.js';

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
