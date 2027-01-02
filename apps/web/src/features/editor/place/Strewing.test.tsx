import { checkSpace } from '@gm/sdk/nav';
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { EditorCategory, SceneDoc } from '@ogm/contracts/browser';

import { move, rotate } from '../map/edit';
import { useOpenMap } from '../map/open-map';
import { strew, strewnOf } from '../map/strew';
import { button, CRATE, drawing, FLOOR, mapCategory, ofMap, openScene, present, stubMap, wait } from './scene.testing';

vi.mock('../../energy/api', () => ({ useEnergy: () => ({ data: undefined }) }));
vi.mock('../../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'creator' } }, isPending: false }),
}));
vi.mock('../SceneryThumbnail', () => ({ SceneryThumbnail: () => null }));

const [floors, props] = mapCategory.subcategories;
const category = {
  ...mapCategory,
  subcategories: [{ ...props, scatter: { label: 'Dressing', on: ['floor'] } }, floors],
} as EditorCategory;

/** A floor of 8 x 6 with a crate of the creator's in it. */
const room: Partial<SceneDoc> = {
  layers: { objects: { kind: 'objects', order: 0 } },
  objects: {
    ...Object.fromEntries(
      Array.from({ length: 48 }, (_, at) => [
        `floor-${at}`,
        { asset: FLOOR, layer: 'objects', pose: { x: at % 8, y: Math.floor(at / 8) }, props: { item: 'floor' } },
      ]),
    ),
    mine: { asset: CRATE, layer: 'objects', pose: { x: 3, y: 3 }, props: { item: 'crate' } },
  },
};
const slider = () => screen.getByRole('slider', { name: 'Dressing' });
const slide = (...values: number[]) => {
  fireEvent.pointerDown(slider());
  for (const value of values) fireEvent.change(slider(), { target: { value } });
};
const letGo = async () => {
  fireEvent.pointerUp(window);
  await wait(50);
};
const strewn = (doc = present()) => Object.entries(doc.objects).filter(([, { props }]) => props?.scattered);

beforeEach(() => stubMap(room));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('strews while it is dragged, as one step, and 0 takes only that away', async () => {
  await openScene({ categories: [category] });
  const before = present();
  slide(5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60);
  await wait(50);
  expect(strewn(useOpenMap.getState().held!.doc).length).toBeGreaterThan(5);
  expect(present()).toBe(before);
  await letGo();
  expect(strewn().length).toBeGreaterThan(5);
  expect(drawing().history.past).toEqual([before]);
  expect(useOpenMap.getState().held).toBeUndefined();
  expect(slider()).toHaveAttribute('aria-valuetext', '60%');

  fireEvent.click(ofMap('Undo'));
  await wait(50);
  expect(present()).toBe(before);
  expect(slider()).toHaveValue('0');
  expect(button('Reshuffle')).toBeDisabled();
  fireEvent.click(ofMap('Redo'));
  await wait(50);
  expect(slider()).toHaveValue('60');
  slide(0);
  await letGo();
  expect(present().objects).toEqual(before.objects);
});

it('keeps what the creator moved, turned or copied when it is reshuffled', async () => {
  let draw = 0;
  vi.spyOn(Math, 'random').mockImplementation(() => (draw++ * 0.618) % 1);
  await openScene({ categories: [category] });
  slide(100);
  await letGo();
  const { pack } = useOpenMap.getState().map!;
  /* The seed is a new one each time, so a crate can already stand where the first one goes. */
  const elsewhere = strewn().filter(([, { pose }]) => pose.x !== 4 || pose.y !== 3);
  const [[moved], [turned]] = elsewhere as unknown as [[string], [string]];
  const ref = (id: string) => {
    const { x, y } = present().objects[id]!.pose;
    return { layer: 'objects', cell: `${x},${y}`, objectId: id };
  };
  /* Into a free cell of the 6 x 6 map: a move onto a piece, onto itself or off the map does nothing. */
  const taken = new Set(
    Object.values(present().objects).flatMap(({ pose, props }) =>
      props?.item === 'floor' ? [] : [`${pose.x},${pose.y}`],
    ),
  );
  const to = Array.from({ length: 36 }, (_, at) => ({ x: at % 6, y: Math.floor(at / 6) })).find(
    ({ x, y }) => !taken.has(`${x},${y}`),
  )!;
  const after = rotate(move(present(), pack.adapter, ref(moved), to), pack.adapter, ref(turned));
  const held = [moved, turned].map((id) => after.objects[id]!);
  expect(held.map(({ props }) => props)).toEqual([{ item: 'crate' }, { item: 'crate' }]);

  const first = present();
  await act(async () => fireEvent.click(button('Reshuffle')));
  expect(strewn().map(([id]) => id)).not.toEqual(strewn(first).map(([id]) => id));
  expect(strewnOf(present())).toMatchObject({ amount: 100 });
  expect(present().objects.mine).toEqual(first.objects.mine);

  const around = {
    pack,
    sprites: drawing().sprites,
    items: [{ id: 'crate', asset: CRATE }],
    on: [{ id: 'floor', asset: FLOOR }],
  };
  const again = strew(after, around, { amount: 100, seed: 5 });
  expect([moved, turned].map((id) => again.objects[id])).toEqual(held);
  /* A map never changes by itself. */
  expect(strew(again, around, { amount: 100, seed: 5 })).toEqual(again);
});

it('is not there without the ground it stands on', async () => {
  cleanup();
  stubMap();
  await openScene({ categories: [category] });
  expect(screen.queryByRole('slider', { name: 'Dressing' })).toBeNull();
});

it('strews the blocks of a game that has no art yet', async () => {
  await openScene({ categories: [category] });
  const { pack } = useOpenMap.getState().map!;
  const ground = Object.values(room.objects!).filter(({ props }) => props?.item === 'floor');
  const plain = {
    ...present(),
    objects: Object.fromEntries(ground.map((object, at) => [`floor-${at}`, { ...object, asset: 'item:floor' }])),
  };
  const next = strew(
    plain,
    { pack, sprites: {}, items: [{ id: 'bush' }], on: [{ id: 'floor' }] },
    { amount: 60, seed: 5 },
  );
  expect(strewn(next).length).toBeGreaterThan(5);
  expect(new Set(strewn(next).map(([, { asset }]) => asset))).toEqual(new Set(['item:bush']));
});

it('keeps what the game walks over in reach, and strews nothing on it', async () => {
  /* A rug in the corner, of another category than the one that strews. */
  const rug = { asset: CRATE, layer: 'objects', pose: { x: 0, y: 5 }, props: { item: 'rug' } };
  stubMap({ ...room, objects: { ...room.objects, rug } });
  const rugs = { id: 'rugs', label: 'Rugs', icon: 'map' };
  const items = [{ id: 'rug', label: 'Rug', asset: CRATE, walk: true }];
  const other = { ...rugs, subcategories: [{ ...rugs, kind: 'assets', items }] } as unknown as EditorCategory;
  let draw = 0;
  vi.spyOn(Math, 'random').mockImplementation(() => (draw++ * 0.618) % 1);
  await openScene({ categories: [category, other] });
  const cells = Array.from({ length: 48 }, (_, n) => ({ x: n % 8, y: Math.floor(n / 8) }));
  slide(100);
  await letGo();
  for (let turn = 0; turn < 40; turn += 1) {
    const blocked = Object.values(present().objects).flatMap(({ pose: { x, y }, props }) =>
      props?.item === 'floor' || props?.item === 'rug' ? [] : [{ x, y }],
    );
    expect(blocked).not.toContainEqual(rug.pose);
    expect(checkSpace({ cells, blocked }).cutOff, `turn ${turn}`).toEqual([]);
    await act(async () => fireEvent.click(button('Reshuffle')));
  }
  expect(strewn().length).toBeGreaterThan(5);
});
