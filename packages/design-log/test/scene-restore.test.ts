import type { SceneDoc, SceneHead, SceneRevision } from '@ogm/contracts';
import { expect, it } from 'vitest';

import { commitScene, restoredScene, SceneBaseUnavailableError } from '../src/index.js';

function store() {
  const doc: SceneDoc = {
    ...{ schemaVersion: 1, game: 'dusk-helm', scene: 'graveyard', packAdapter: 'smallscaleint', hd2d: {} },
    layers: { decor: { kind: 'objects', order: 0 } },
    objects: {
      tree: { asset: 'oak', layer: 'decor', pose: { x: 2, y: 3 } },
      grave: { asset: 'grave', layer: 'decor', pose: { x: 5, y: 1 } },
    },
  };
  const at = { head: { rev: 0, doc } as SceneHead, log: [] as SceneRevision[] };
  return {
    at,
    save(edited: SceneDoc) {
      const by = { author: 'kevin', source: 'editor', label: 'edit', now: new Date(0) } as const;
      const result = commitScene({ ...at, ...by, doc: edited, baseRev: at.head.rev });
      if (!result.ok || !result.revision) throw new Error('not saved');
      at.head = result.head;
      at.log.push(result.revision);
    },
  };
}

it('goes back to an older revision and keeps what the creator owns now', () => {
  const { at, save } = store();
  const original = at.head.doc;
  const { tree, grave } = original.objects;
  save({ ...original, objects: { tree: tree!, grave: { ...grave!, lockedBy: 'creator' } } });
  const objects = { ...at.head.doc.objects, tree: { ...tree!, pose: { x: 9, y: 9 } } };
  save({ ...at.head.doc, objects });
  expect(at.head.doc.objects.tree).toMatchObject({ pose: { x: 9, y: 9 }, lockedBy: 'creator' });

  expect(restoredScene(at.head, at.log, 2)).toEqual(at.head.doc);
  save(restoredScene(at.head, at.log, 0));

  expect(at.head.rev).toBe(3);
  expect(at.head.doc.objects).toEqual({
    tree: { ...tree, lockedBy: 'creator' },
    grave: { ...grave, lockedBy: 'creator' },
  });
  expect(() => restoredScene(at.head, at.log, 4)).toThrow(SceneBaseUnavailableError);
});
