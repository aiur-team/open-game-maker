import type { SceneDoc } from '@ogm/contracts';
import { expect, it } from 'vitest';

import { drawn } from './drawn.js';
import { running } from './running.js';

const head = (doc: SceneDoc) => ({ rev: 1, doc });
const pool = (...docs: SceneDoc[]) => ({
  list: async () => docs.map((doc) => ({ scene: doc.scene, rev: 1, hash: '0'.repeat(64) })),
  read: async ({ scene }: { scene: string }) => head(docs.find((doc) => doc.scene === scene)!),
});

it('shows a place it refuses, and says why', async () => {
  const { controller, instance } = await running();
  expect(instance.loadScene!(head(drawn(['s#', '##'])))).toBeUndefined();
  expect(controller.position()).toEqual([0, 1, 0]);
  expect(instance.loadScene!(head(drawn(['##'])))).toEqual({ refused: 'no start' });
  expect(controller.position(), 'on the floor there is').toEqual([0, 1, 0]);
  expect(instance.checkScene!(drawn(['s# #']), {})).toMatchObject({ at: [{ x: 3, y: 0 }] });
});

it('tries a place from its start or from the cell pointed at, and leaves the run alone when it is refused', async () => {
  const { controller, instance } = await running();
  const before = instance.serialize();
  expect(instance.tryScene!(head(drawn(['##'])), {})).toEqual({ refused: 'no start' });
  expect(instance.serialize()).toEqual(before);
  const place = head(drawn(['####', 's###', '####']));
  expect(instance.tryScene!(place, {})).toBeUndefined();
  expect(controller.position()).toEqual([0, 1, 1]);
  instance.tryScene!(place, {}, { x: 2, y: 1 });
  expect(controller.position()).toEqual([2, 1, 1]);
});

it('plays in a place of the pool, and in the same one when the run goes on', async () => {
  const [one, other] = [drawn(['s#'], 'one'), drawn(['##', '#s'], 'other')];
  const first = await running(undefined, { scenes: pool(one) });
  expect(first.controller.position()).toEqual([0, 1, 0]);
  const saved = first.instance.serialize();
  expect(saved.data.place).toBe('one');
  for (let seed = 1; seed < 6; seed += 1) {
    const again = await running(undefined, { scenes: pool(other, one), save: saved, seed });
    expect(again.instance.serialize()).toEqual(saved);
  }
});

it('goes on in the place of a save that comes later, and on a start when that place is gone', async () => {
  const places = [drawn(['s###'], 'one'), drawn(['##', '#s'], 'other')];
  const { controller, instance } = await running(undefined, { scenes: pool(places[1]!) });
  const saved = instance.serialize();
  saved.data.place = 'one';
  saved.data.players.player_0!.position = [3, 1, 0];
  instance.restore(saved);
  expect(controller.position(), 'nobody knows that place').toEqual([1, 1, 1]);
  expect(instance.serialize().data.place).toBe('other');

  const later = await running(undefined, { scenes: pool(...places) });
  later.instance.restore(saved);
  expect(later.instance.serialize()).toEqual(saved);
});

it('plays in its own room when no place can be had', async () => {
  const broken = { list: async () => [{ scene: 'gone', rev: 1, hash: '0'.repeat(64) }], read: () => Promise.reject() };
  for (const scenes of [undefined, pool(), pool(drawn(['##'])), broken])
    expect((await running(undefined, { scenes })).controller.position()).toEqual([-3, 1, 0]);
});
