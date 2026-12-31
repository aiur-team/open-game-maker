import { expect, it } from 'vitest';

import type { DesignDoc } from '@ogm/contracts/browser';
import { reduce } from '@ogm/design-log/browser';

import { inverseIntent } from './session-history';
import { replayIntent, updateThingIntent } from './transactions';

const entityId = 'e_01BX5ZZKBKACTAV9WEVGEMMVRZ';
const buildId = 'b_01BX5ZZKBKACTAV9WEVGEMMVRZ';
const docWith = (props: object) =>
  ({
    schemaVersion: 1,
    globals: {},
    entities: {
      [entityId]: {
        ...{ id: entityId, prefab: 'skeleton', level: 'crypt', origin: 'build' },
        props: { 'enemy.speed': 1, ...props },
      },
    },
  }) as DesignDoc;

/* An override that stays after Undo would hide what an agent changes in that thing later. */
it.each([
  ['with a place of its own', { pose: { position: [1, 0, 2] } }],
  ['without one', {}],
])('leaves nothing behind when a lock on the build’s own thing is undone: %s', (_, props) => {
  const doc = docWith(props);
  const lock = updateThingIntent(doc, entityId, { thing: { locked: true } }, 'Locked skeleton');
  expect(lock.doc.entities[entityId]!.props).toEqual({ 'enemy.speed': 1, ...props, thing: { locked: true } });
  expect(replayIntent(lock, doc)).toMatchObject({ patches: lock.patches, inverse: lock.inverse, doc: lock.doc });
  const undo = inverseIntent(lock, lock.doc);
  expect(undo.doc).toEqual(doc);
  const unlock = updateThingIntent(lock.doc, entityId, { thing: {} }, 'Unlocked skeleton');
  for (const second of [undo, unlock]) {
    const txs = [lock, second].map(({ commands, patches, inverse }, index) => ({
      ...{ id: `tx_01BX5ZZKBKACTAV9WEVGEMMVR${index}`, gameId: 'game', branchId: 'main', rev: index + 1 },
      ...{ baseBuildId: buildId, kind: 'manual', label: '', commands, patches, inverse },
    }));
    const input = { gameId: 'game', branchId: 'main', buildId, baseDoc: doc, txs } as never;
    expect(reduce(input)).toMatchObject({ entries: {}, entityOps: {} });
    expect(Object.keys(reduce(input).entityOps)).toEqual([]);
  }
});
