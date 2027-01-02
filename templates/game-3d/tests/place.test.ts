import type { SceneDoc } from '@ogm/contracts';
import { expect, it, vi } from 'vitest';

import { pointOf } from '@ogm/contracts/browser';

import { DEFAULT_PLAN, DEFAULT_ROOM } from '../src/plan.js';
import { createScene } from '../src/scene.js';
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

it('keeps a room’s positions and its place while a guest cannot read that one, and reads it again', async () => {
  vi.useFakeTimers();
  const scenes = pool(drawn(['s###'], 'one'));
  const host = await running(undefined, { scenes });
  host.run(20);
  const snapshot = host.instance.net!.snapshot();
  const list = vi.fn(scenes.list).mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('offline'));
  const guest = await running(undefined, { scenes: { ...scenes, list } });
  const plans: number[] = [];
  guest.controller.onPlace(({ cells }) => void plans.push(cells.length));
  const receive = async () => {
    for (let index = 0; index < 20; index += 1) guest.instance.net!.applySnapshot(structuredClone(snapshot));
    await vi.advanceTimersByTimeAsync(0);
    expect(guest.instance.net!.snapshot()).toEqual(snapshot);
  };
  await receive();
  expect(list, 'once for all of them').toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(5000);
  await receive();
  await receive();
  expect(plans, 'its own room, then the one of the host').toEqual([plans[0], 4]);
  expect(list).toHaveBeenCalledTimes(3);
  vi.useRealTimers();
});

it('plays in its own room when no place can be had', async () => {
  const broken = { list: async () => [{ scene: 'gone', rev: 1, hash: '0'.repeat(64) }], read: () => Promise.reject() };
  for (const scenes of [undefined, pool(), pool(drawn(['##'])), broken])
    expect((await running(undefined, { scenes })).controller.position()).toEqual([-3, 1, 0]);
});

/** What the editor is told about the place the player stands in. */
const standing = (instance: Awaited<ReturnType<typeof running>>['instance']) => {
  const here = instance.sceneHere!();
  if (!here || 'refused' in here) throw new Error(here?.refused);
  return here;
};
const withWall = (doc: SceneDoc, x: number, y: number): SceneDoc => {
  const wall = { asset: 'item:wall', layer: 'objects', pose: { x, y }, props: { item: 'wall' } };
  return { ...doc, objects: { ...doc.objects, wall } };
};

it('takes a wall into the room the player stands in, and everybody stays where they are', async () => {
  const { controller, instance, run } = await running();
  run(20);
  const before = instance.serialize();
  const { key, doc, from, ground } = standing(instance);
  expect(from, 'nobody saved this room').toBeUndefined();
  const scene = createScene(DEFAULT_PLAN);
  controller.onPlace(scene.setPlan);

  instance.liveEdit!.applyScene(withWall(doc, 9, 9), key);
  expect(instance.serialize()).toEqual(before);
  expect(scene.worldToScreen('object:wall')).not.toBeNull();
  const { x, y } = scene.worldToScreen('object:wall')!;
  expect(scene.pick(x, y)).toEqual([{ kind: 'entity', id: 'object:wall' }]);
  const [wallX, , wallZ] = pointOf(ground, { x: 9, y: 9 });
  expect(instance.playFrom!([wallX, 0, wallZ]), 'it is solid').toMatchObject({ ok: false });

  // In play it is a wall like the others, and pointing finds the player again.
  instance.liveEdit!.setMode('play');
  expect(scene.worldToScreen('object:wall')).toBeNull();
  expect(standing(instance)).toMatchObject({ key, doc: { objects: { wall: {} } } });
  scene.dispose();
});

it('takes one cell out of the joined floor and puts it back', async () => {
  const { controller, instance } = await running();
  const { doc, key } = standing(instance);
  const scene = createScene(DEFAULT_PLAN);
  controller.onPlace(scene.setPlan);
  const at = scene.worldToScreen('object:floor-9-9')!;
  const [found] = scene.pick(at.x, at.y);
  expect(found).toEqual({ kind: 'entity', id: 'object:floor-9-9' });

  const without = structuredClone(doc);
  delete without.objects['floor-9-9'];
  instance.liveEdit!.applyScene(without, key);
  expect(scene.pick(at.x, at.y)).toEqual([]);
  expect(instance.playFrom!([3, 0, 3]), 'there is no floor').toMatchObject({ ok: false });
  instance.liveEdit!.applyScene(doc, key);
  expect(scene.pick(at.x, at.y)).toEqual([found]);
  expect(instance.playFrom!([3, 0, 3])).toMatchObject({ ok: true });
  scene.dispose();
});

it('moves only a player who would stand in the new wall', async () => {
  const { controller, instance } = await running();
  instance.net!.spawn(1, 'player_1');
  const { doc, key } = standing(instance);
  instance.playFrom!([0, 0, 0]);
  instance.liveEdit!.applyScene(withWall(doc, 6, 6), key);
  expect(controller.position()).toEqual([-3, 1, 0]);
  expect(controller.position('player_1')).toEqual([3, 1, 0]);
});

it('goes on in the changed room after a reload, once the editor has saved it', async () => {
  const { instance } = await running();
  const { doc, key } = standing(instance);
  const saved = { ...withWall(doc, 9, 9), scene: 'scene-1' };
  instance.liveEdit!.applyScene(saved, key);
  expect(standing(instance).key, 'it is still the same place').toBe(key);

  const again = await running(undefined, { scenes: pool(saved), save: instance.serialize() });
  expect(standing(again.instance)).toMatchObject({ doc: saved, from: { scene: 'scene-1', rev: 1 } });
  // A save from before the change is still in the room every new game has.
  const old = await running(undefined, {
    scenes: pool(saved),
    save: { saveSchemaVersion: 1, data: { tick: 1, players: {} } },
  });
  expect(standing(old.instance).doc).toEqual(DEFAULT_ROOM);
});

it('leaves a drawing that was only opened from the map to the map', async () => {
  const { instance } = await running();
  instance.loadScene!(head(drawn(['s#'])));
  expect(instance.sceneHere!()).toMatchObject({ refused: expect.any(String) });
});
