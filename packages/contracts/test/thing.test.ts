import { expect, it } from 'vitest';

import { arenaPlacementSchema, thingOf, withThing } from '../src/game.js';
import { SceneDocSchema } from '../src/scene.js';

const stone = { asset: 'stone', layer: 'things', pose: { x: 1, y: 2 } };
const imp = { id: 'a1', enemy: 'imp', position: [0, 0, 0] as [number, number, number] };

/* Every saved piece has it, so reading it as a lock would freeze the whole map. */
it("does not read a scene piece's lockedBy as a lock", () => {
  expect(thingOf({ ...stone, lockedBy: 'creator' } as object)).not.toHaveProperty('locked');
  expect(thingOf(withThing(stone, { locked: true }))).toEqual({ locked: true });
});

it('keeps a name where the canvas allows one, and leaves no trace when it is taken off', () => {
  const named = withThing(stone, { name: 'Gate', tags: ['red-key'] });
  expect(named).toEqual({ ...stone, props: { thing: { name: 'Gate', tags: ['red-key'] } } });
  expect(withThing(named, { name: undefined, tags: [], size: 1 })).toEqual(stone);
  const placed = withThing(imp, { size: 1.5, tint: '#2f6bff' });
  expect(placed).toEqual({ ...imp, thing: { size: 1.5, tint: '#2f6bff' } });
  expect(arenaPlacementSchema.parse(placed)).toEqual(placed);
  expect(withThing(placed, { size: undefined, tint: undefined })).toEqual(imp);
  const entity = { prefab: 'gate', props: { pose: 1 } };
  expect(withThing(withThing(entity, { group: 'g1' }), { group: undefined })).toEqual(entity);
});

it('reads damaged data as nothing set', () => {
  expect(thingOf({ props: { thing: { name: 7 } } })).toEqual({});
  expect(thingOf({})).toEqual({});
  expect(thingOf({ props: { thing: { name: 'x'.repeat(41), locked: true, layer: 1 } } })).toEqual({
    locked: true,
    layer: 1,
  });
  expect(withThing({ props: { thing: { layer: 1 } } }, { name: 'Gate' }).props.thing).toEqual({
    layer: 1,
    name: 'Gate',
  });
});

/* Published builds carry this strict schema from before `thing` and must open the scene. */
it('fits in the scene documents of older builds', () => {
  const doc = {
    schemaVersion: 1,
    game: 'crypt',
    scene: 'hall',
    packAdapter: 'models-3d',
    layers: { things: { kind: 'objects', order: 0 } },
    objects: { stone: withThing(stone, { name: 'Gate' }) },
    hd2d: {},
  };
  expect(SceneDocSchema.parse(doc).objects.stone).toEqual(doc.objects.stone);
});
