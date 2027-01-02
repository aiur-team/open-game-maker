import type { SceneDoc, SceneEntry } from '@ogm/contracts';
import { expect, it, vi } from 'vitest';

import { readScenePool, sceneFinder } from './scene-pool.js';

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

it('asks for a missing scene again, less and less often, and never twice at once', async () => {
  vi.useFakeTimers();
  const list = vi.fn(async () => [entry('other')]);
  const read = vi.fn(async ({ scene }: { scene: string }) => ({ rev: 2, doc: doc(scene) }));
  const found = vi.fn();
  const find = sceneFinder({ scenes: { list, read } }, found);
  const play = async (seconds: number) => {
    for (let tick = 0; tick < seconds * 10; tick += 1) {
      find('hall');
      await vi.advanceTimersByTimeAsync(100);
    }
  };
  await play(1);
  expect(list).toHaveBeenCalledTimes(1);
  await play(600);
  expect(list.mock.calls.length).toBeLessThan(20);
  expect(read, 'the others are known already').not.toHaveBeenCalled();
  list.mockResolvedValue([entry('hall')]);
  await play(61);
  expect(found.mock.calls[0]![0]).toMatchObject({ doc: doc('hall') });
  vi.useRealTimers();
});
