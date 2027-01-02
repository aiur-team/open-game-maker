import type { SceneDoc, SceneEntry } from '@ogm/contracts';
import { expect, it } from 'vitest';

import { readScenePool } from './scene-pool.js';

const entry = (scene: string): SceneEntry => ({ scene, rev: 2, hash: '0'.repeat(64), fields: { theme: 'crypt' } });
const doc = (scene: string) => ({ scene }) as SceneDoc;

it('reads each listed revision, and leaves out what it cannot have', async () => {
  const asked: object[] = [];
  const scenes = {
    list: async () => [entry('hall'), entry('gone')],
    async read(ref: { scene: string }) {
      asked.push(ref);
      if (ref.scene === 'gone') throw new Error('changed meanwhile');
      return { rev: 2, doc: doc(ref.scene) };
    },
  };
  const from = { scene: 'hall', rev: 2, hash: '0'.repeat(64) };
  expect(await readScenePool({ scenes })).toEqual([{ from, doc: doc('hall') }]);
  expect(asked[0], 'the host takes a reference alone').toEqual(from);
  expect(await readScenePool({})).toEqual([]);
  expect(await readScenePool({ scenes: { ...scenes, list: () => Promise.reject(new Error('offline')) } })).toEqual([]);
});
