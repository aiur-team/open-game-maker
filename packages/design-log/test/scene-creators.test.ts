import type { SceneDoc, SceneHead, SceneRevision } from '@ogm/contracts';
import { beforeEach, expect, it } from 'vitest';

import { commitScene, sceneAt } from '../src/index.js';

const start: SceneDoc = {
  ...{ schemaVersion: 1, game: 'game', scene: 'hall', packAdapter: 'models-3d', hd2d: {} },
  layers: { decor: { kind: 'objects', order: 0 }, floor: { kind: 'tiles', order: 1, tiles: {} } },
  objects: {
    tree: { asset: 'oak', layer: 'decor', pose: { x: 1, y: 1 } },
    grave: { asset: 'grave', layer: 'decor', pose: { x: 5, y: 1 } },
  },
};
let head: SceneHead;
let log: SceneRevision[];
beforeEach(() => {
  head = { rev: 0, doc: start };
  log = [];
});

/** One tab saves an edit of the scene as it was at `baseRev`. */
function save(baseRev: number, edit: (doc: SceneDoc) => void, replaces = baseRev, author = 'creator') {
  const doc = structuredClone(sceneAt(head, log, baseRev));
  edit(doc);
  const now = new Date('2026-12-30T12:00:00Z');
  const result = commitScene({ head, log, doc, baseRev, author, source: 'editor', label: '', now, replaces });
  if (result.ok && result.revision) {
    head = result.head;
    log.push(result.revision);
  }
  return result;
}
const move =
  (id: string, x: number) =>
  ({ objects }: SceneDoc) =>
    void (objects[id]!.pose = { x, y: 1 });

it('keeps both when two tabs changed different pieces', () => {
  save(0, move('tree', 9));
  expect(save(0, move('grave', 8))).toMatchObject({ ok: true, rebased: true });
  expect([head.doc.objects.tree!.pose.x, head.doc.objects.grave!.pose.x]).toEqual([9, 8]);
});

it.each([
  ['moved it elsewhere', move('tree', 7)],
  ['deleted it', ({ objects }: SceneDoc) => void delete objects.tree],
])('refuses the later of two saves of one piece when it %s, until its maker knows', (_, edit) => {
  save(0, move('tree', 9));
  expect(save(0, edit)).toMatchObject({
    ok: false,
    conflicts: [{ unit: 'object:tree', reason: 'changed_since_base' }],
  });
  expect(head).toMatchObject({ rev: 1, doc: { objects: { tree: { pose: { x: 9 } } } } });
  expect(save(0, edit, 1)).toMatchObject({ ok: true });
  expect(sceneAt(head, log, 1).objects.tree!.pose.x).toBe(9);
});

it('refuses to delete a layer that somebody put a piece on meanwhile', () => {
  save(0, ({ layers }) => void (layers.floor!.tiles = { '0,0': { asset: 'grass' } }));
  expect(save(0, ({ layers }) => void delete layers.floor)).toMatchObject({
    ok: false,
    conflicts: [{ unit: 'tile:floor:0,0' }],
  });
});

it('takes the same edit twice, as after an answer that got lost', () => {
  save(0, move('tree', 9));
  expect(save(0, move('tree', 9))).toMatchObject({ ok: true, revision: null });
});

it('still puts a creator’s edit over an agent’s', () => {
  save(0, move('tree', 9), 0, 'agent:7');
  expect(save(0, move('tree', 7))).toMatchObject({ ok: true });
  expect(head.doc.objects.tree!.pose.x).toBe(7);
});
