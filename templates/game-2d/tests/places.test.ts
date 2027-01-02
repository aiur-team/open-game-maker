import type { HostApi, SceneDoc } from '@ogm/contracts';
import { expect, it, vi } from 'vitest';

import { connectPhaserLifecycle, defaultDesign, game, getGameContext } from '../src/game.js';
import { GROUND_Y } from '../src/state.js';

/** A level as the map saves it: what is in it, and in which cell. */
const level = (scene: string, ...pieces: [item: string, x: number, y: number][]): SceneDoc => ({
  ...{ schemaVersion: 1, game: 'game', scene, packAdapter: 'models-3d', hd2d: {} },
  bounds: { width: 16, height: 16 },
  layers: { objects: { kind: 'objects', order: 0 } },
  objects: Object.fromEntries(
    pieces.map(([item, x, y], index) => [
      `${item}-${index}`,
      { asset: `item:${item}`, layer: 'objects', pose: { x, y }, props: { item } },
    ]),
  ),
});
const pool = (...docs: SceneDoc[]) =>
  ({
    rng: { int: () => 0 },
    scenes: {
      list: async () => docs.map(({ scene }) => ({ scene, rev: 1, hash: '0'.repeat(64) })),
      read: async ({ scene }: { scene: string }) => ({ rev: 1, doc: docs.find((doc) => doc.scene === scene)! }),
    },
  }) as unknown as HostApi;
const mount = (host = {} as HostApi, save?: Parameters<typeof game.mount>[2]) =>
  game.mount(host, structuredClone(defaultDesign), save);
const platforms = () => getGameContext().state.platforms.map(({ x, y, width }) => [x, y, width]);
const player = () => getGameContext().state.players.get(0)!.pos;
const own = [[400, 320, 200]];
const road = level('road', ['platform', 2, 15], ['platform', 3, 0], ['start', 5, 15], ['rug', 1, 1]);

it('shows a new, empty level, and then what the creator placed in it', async () => {
  const instance = await mount();
  const restartScene = vi.fn();
  connectPhaserLifecycle({ pause: vi.fn(), resume: vi.fn(), dispose: vi.fn(), restartScene });
  expect(platforms()).toEqual(own);
  expect(instance.loadScene!({ rev: 1, doc: level('road') })).toBeUndefined();
  expect(platforms()).toEqual([]);
  expect(player()).toEqual({ x: 96, y: GROUND_Y - 40 });

  instance.loadScene!({ rev: 2, doc: road });
  expect(platforms(), 'the lowest cells stand on the ground').toEqual([
    [100, GROUND_Y - 40, 40],
    [140, GROUND_Y - 640, 40],
  ]);
  expect(player()).toEqual({ x: 220, y: GROUND_Y - 40 });
  expect(restartScene).toHaveBeenLastCalledWith({ width: 640 });
  const walker = (y: number) => instance.validatePlacement!('walker', { position: [140, y, 0] }).ok;
  expect([walker(-200), walker(-201)], 'an enemy can stand as high as the level goes').toEqual([true, false]);
  instance.dispose();
});

it('keeps the open level while a setting of the game changes', async () => {
  const instance = await mount();
  instance.tryScene!({ rev: 1, doc: road }, {});
  const before = [platforms(), { ...player() }];
  const next = { ...defaultDesign, globals: { ...defaultDesign.globals, 'player.speed': 300 } };
  instance.applyDesign(next, [{ op: 'replace', path: ['globals', 'player.speed'], value: 300 }]);
  expect([platforms(), player()]).toEqual(before);
  expect(getGameContext().design.globals['player.speed']).toBe(300);
  instance.dispose();
});

it('plays a level of the pool, and goes on in it with a save', async () => {
  const first = await mount(pool(road));
  expect(platforms()).toHaveLength(2);
  getGameContext().state.players.get(0)!.pos = { x: 300, y: 200 };
  const saved = first.serialize();
  expect(first.migrate!({ ...saved, saveSchemaVersion: 0 })).toEqual(saved);
  first.dispose();

  const again = await mount(pool(level('other'), road), saved);
  expect(again.serialize()).toEqual(saved);
  expect(platforms()).toHaveLength(2);
  again.dispose();

  const gone = await mount(pool(level('other')), saved);
  expect(gone.serialize().data).toMatchObject({ place: 'other', players: [{ pos: { x: 96, y: 400 } }] });
  gone.dispose();
});

it('goes on in its own level with a save from there', async () => {
  const first = await mount();
  const saved = first.serialize();
  expect(saved.data).not.toHaveProperty('place');
  first.dispose();
  const again = await mount(pool(road), saved);
  expect(platforms()).toEqual(own);
  expect(again.serialize()).toEqual(saved);
  again.dispose();
});

it('shows its own level in the editor, which changes that one, until the creator opens another', async () => {
  const instance = await mount(pool(road));
  const { places } = getGameContext();
  places.settle();
  expect(platforms(), 'a player sees the one of the pool').toHaveLength(2);
  getGameContext().editing = () => true;
  places.settle();
  expect(platforms()).toEqual(own);
  instance.loadScene!({ rev: 1, doc: road });
  places.settle();
  expect(platforms()).toHaveLength(2);
  instance.dispose();
});

it('keeps a room’s positions and its level while a guest cannot read that one, and reads it again', async () => {
  vi.useFakeTimers();
  const host = await mount(pool(road));
  getGameContext().state.players.get(0)!.pos = { x: 300, y: 200 };
  const snapshot = host.net!.snapshot();
  host.dispose();

  const scenes = pool(road).scenes!;
  const list = vi.fn(scenes.list).mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('offline'));
  const guest = await mount({ ...pool(), scenes: { ...scenes, list } } as HostApi);
  const receive = async () => {
    for (let index = 0; index < 20; index += 1) guest.net!.applySnapshot(structuredClone(snapshot));
    await vi.advanceTimersByTimeAsync(0);
    expect(guest.net!.snapshot()).toEqual(snapshot);
  };
  await receive();
  expect(platforms(), 'it has no other to show').toEqual(own);
  expect(list, 'once for all of them').toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(5000);
  await receive();
  await receive();
  expect(platforms()).toHaveLength(2);
  expect(list).toHaveBeenCalledTimes(3);
  guest.dispose();
  vi.useRealTimers();
});
