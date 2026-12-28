import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { EditorCategory, SceneDoc } from '@ogm/contracts/browser';

import { useOpenMap } from '../map/open-map';
import { AssetCards } from '../place/AssetCards';
import { PlaceLayer } from '../place/PlaceLayer';
import {
  button,
  canvas,
  CRATE,
  FLOOR,
  mapCategory,
  middle,
  ofMap,
  openScene,
  pieces,
  present,
  press,
  stubMap,
} from '../place/scene.testing';
import Properties from '../slots/properties';
import { Canvas } from './Canvas';
import { Tools } from './Tools';
import { pointer } from './tools.testing';

vi.mock('../../energy/api', () => ({ useEnergy: () => ({ data: undefined }) }));
vi.mock('../../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'creator' } }, isPending: false }),
}));
vi.mock('../SceneryThumbnail', () => ({ SceneryThumbnail: () => null }));

const at = (asset: string, x: number, y: number) => ({ asset, layer: 'objects', pose: { x, y }, rotation: 0 });
/** Two floors beside each other, and a crate. */
const room: Partial<SceneDoc> = {
  layers: { objects: { kind: 'objects', order: 0 } },
  objects: { left: at(FLOOR, 1, 1), right: at(FLOOR, 2, 1), crate: at(CRATE, 0, 3) },
};
const slots = { assets: AssetCards, tools: Tools, canvas: Canvas, properties: Properties, layers: [PlaceLayer] };
const open = (props: Parameters<typeof openScene>[0] = {}) => openScene({ slots, ...props });

beforeEach(() => stubMap(room));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const tool = (name: string) => fireEvent.click(document.querySelector(`[data-editor-tool="${name}"]`)!);
const selected = () => useOpenMap.getState().selection.map(({ objectId, cell }) => objectId ?? cell);
const box = () => document.querySelector<HTMLElement>('.on-map .ent:has(.hdl.move)');
/** Draws a box over the cells (1, 1) and (2, 1). */
const boxBoth = () => {
  const mouse = pointer(canvas(), 'mouse');
  const [left, top] = middle(1, 1);
  const [right] = middle(2, 1);
  mouse.down(left - 25, top - 60);
  mouse.move(right + 25, top + 30);
  expect(document.querySelector('.boxed')).not.toBeNull();
  mouse.up(right + 25, top + 30);
};
/** The page point that the box of a thing stands on. */
const foot = () => {
  const { left, top, width, height } = box()!.style;
  return [parseFloat(left) + parseFloat(width) / 2, 44 + parseFloat(top) + parseFloat(height) * 0.83];
};
const near = ([x, y]: number[]) => [expect.closeTo(x!, 3), expect.closeTo(y!, 3)];

it('moves the selected pieces by arrow keys, a cell at a time and as one step, and deletes them', async () => {
  await open();
  boxBoth();
  const key = (name: string) => fireEvent.keyDown(document.body, { key: name });
  key('ArrowRight');
  key('ArrowRight');
  key('ArrowDown');
  await waitFor(() => expect(pieces()).toEqual(['crate 0,3', 'floor 3,2', 'floor 4,2']));
  fireEvent.click(button('Undo'));
  expect(pieces()).toEqual(['crate 0,3', 'floor 1,1', 'floor 2,1']);
  boxBoth();
  key('Delete');
  expect(pieces()).toEqual(['crate 0,3']);
  fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true });
  expect(pieces()).toEqual(['crate 0,3', 'floor 1,1', 'floor 2,1']);
});

it('adds and takes away pieces, selects all of a kind, and everything but the ground', async () => {
  await open();
  tool('select');
  await press([1, 1]);
  await press([0, 3]);
  expect(selected()).toEqual(['left', 'crate']);
  await press([0, 3]);
  expect(selected()).toEqual(['left']);
  fireEvent.click(button('All 2'));
  expect(selected()).toEqual(['left', 'right']);
  fireEvent.keyDown(document.body, { key: 'a', metaKey: true });
  expect(selected()).toEqual(['crate']);
});

describe('Select on an open map scene', () => {
  it('moves the piece that is dragged, as one step of the editor’s Undo', async () => {
    await open();
    await press([2, 1], [3, 1], [3, 0]);
    expect(pieces()).toEqual(['crate 0,3', 'floor 1,1', 'floor 3,0']);
    expect(selected()).toEqual(['right']);
    fireEvent.click(button('Undo'));
    expect(pieces()).toEqual(['crate 0,3', 'floor 1,1', 'floor 2,1']);
    expect(button('Undo')).toBeDisabled();
    fireEvent.click(button('Redo'));
    expect(pieces()).toEqual(['crate 0,3', 'floor 1,1', 'floor 3,0']);
    expect(button('Redo')).toBeDisabled();
  });

  it('shows the piece where it would be, and leaves it where it last could go', async () => {
    await open();
    await press([2, 1]);
    expect(selected()).toEqual(['right']);
    expect(foot()).toEqual(near(middle(2, 1)));
    const mouse = pointer(canvas(), 'mouse');
    mouse.down(...middle(2, 1));
    mouse.move(...middle(3, 1));
    expect(foot()).toEqual(near(middle(3, 1)));
    expect(pieces()).toContain('floor 2,1');
    mouse.move(390, 60);
    expect(foot()).toEqual(near(middle(3, 1)));
    mouse.up(390, 60);
    expect(pieces()).toEqual(['crate 0,3', 'floor 1,1', 'floor 3,1']);
  });

  it('finds the piece under the keyboard’s cursor', async () => {
    await open();
    const surface = screen.getByRole('application', { name: 'Select on the canvas' });
    const [x, y] = middle(2, 1);
    /* From the middle of the stage, a twentieth of it at a time. */
    for (const [key, times] of [
      [x < 200 ? 'ArrowLeft' : 'ArrowRight', Math.round(Math.abs(x - 200) / 20)],
      [y < 444 ? 'ArrowUp' : 'ArrowDown', Math.round(Math.abs(y - 444) / 40)],
    ] as const)
      for (let step = 0; step < times; step += 1) fireEvent.keyDown(surface, { key });
    fireEvent.keyDown(surface, { key: 'Enter' });
    await waitFor(() => expect(selected()).toEqual(['right']));
  });

  it('puts the piece back when a second finger comes to move the map', async () => {
    await open();
    const [finger, second] = [pointer(canvas()), pointer(canvas(), 'touch', 2)];
    await press([2, 1]);
    finger.down(...middle(2, 1));
    finger.move(...middle(3, 1));
    second.down(...middle(1, 2));
    expect(foot()).toEqual(near(middle(2, 1)));
    second.up(...middle(1, 2));
    finger.up(...middle(3, 1));
    expect(pieces()).toContain('floor 2,1');
    expect(button('Undo')).toBeDisabled();
  });

  it('takes the pieces in a box, which move, and go into the trash, together', async () => {
    await open();
    boxBoth();
    expect(selected()).toEqual(['left', 'right']);
    await press([1, 1], [1, 0]);
    expect(pieces()).toEqual(['crate 0,3', 'floor 1,0', 'floor 2,0']);
    fireEvent.click(button('Undo'));
    expect(pieces()).toEqual(['crate 0,3', 'floor 1,1', 'floor 2,1']);
  });

  it('takes what stands in a box, and not the floor that a brush painted under it', async () => {
    stubMap({ ...room, objects: { ...room.objects, crate: at(CRATE, 2, 1) } });
    await open();
    boxBoth();
    expect(selected()).toEqual(['crate']);
  });
});

describe('a finger on an open map scene', () => {
  const drag = async (from: [number, number], to: [number, number]) => {
    const finger = pointer(canvas());
    finger.down(...middle(...from));
    finger.move(...middle(...to));
    finger.up(...middle(...to));
    await new Promise((resolve) => setTimeout(resolve, 50));
  };
  const view = () => useOpenMap.getState().map!.view;

  it('looks around over a floor of tiles, and leaves the scene’s history empty', async () => {
    stubMap({
      packAdapter: 'smallscaleint',
      layers: { floor: { kind: 'tiles', order: 0, tiles: tiles('ground', '1,1', '2,1') } },
    });
    await open();
    const before = view();
    await drag([2, 1], [3, 1]);
    expect(view()).not.toEqual(before);
    expect(Object.keys(present().layers.floor!.tiles!)).toEqual(['1,1', '2,1']);
    expect(button('Undo')).toBeDisabled();
  });

  it('selects with a tap that shakes, and then moves what it selected', async () => {
    await open();
    const finger = pointer(canvas());
    const [x, y] = middle(2, 1);
    finger.down(x, y);
    finger.move(x + 8, y);
    finger.up(x + 8, y);
    await waitFor(() => expect(selected()).toEqual(['right']));
    const before = view();
    await drag([2, 1], [3, 1]);
    expect(view()).toEqual(before);
    expect(pieces()).toContain('floor 3,1');
  });

  it('goes on moving the map after a pinch, and moves no piece', async () => {
    await open();
    await press([2, 1]);
    const [finger, second] = [pointer(canvas()), pointer(canvas(), 'touch', 2)];
    finger.down(...middle(2, 1));
    second.down(...middle(1, 2));
    second.up(...middle(1, 2));
    const before = view();
    finger.move(...middle(3, 1));
    expect(view()).not.toEqual(before);
    finger.up(...middle(3, 1));
    expect(pieces()).toContain('floor 2,1');
    expect(button('Undo')).toBeDisabled();
  });
});

describe('the one selected piece of an open map scene', () => {
  it('has the boards’ handles, by which it moves and turns', async () => {
    await open();
    await press([2, 1]);
    const move = pointer(button('Move'));
    move.down(...middle(2, 1));
    move.move(...middle(3, 1));
    move.up(...middle(3, 1));
    expect(pieces()).toContain('floor 3,1');
    const orbit = document.querySelector<HTMLElement>('.orbit')!;
    orbit.getBoundingClientRect = () => new DOMRect(155, 369, 90, 90);
    const turn = pointer(button('Rotate'));
    turn.down(260, 414);
    turn.move(200, 474);
    turn.up(200, 474);
    // A quarter turn clockwise, where a scene counts the other way around.
    expect(present().objects.right!.rotation).toBe(270);
    fireEvent.click(button('Undo'));
    expect(present().objects.right!.rotation).toBe(0);
    expect(pieces()).toContain('floor 3,1');
  });

  it('has nothing around it while a card is in hand', async () => {
    await open({ onAttachAssets: vi.fn() });
    await press([2, 1]);
    const around = () => document.querySelectorAll('.ev-canvas .hdl');
    expect(around()).toHaveLength(3);
    fireEvent.click(button('Floor'));
    expect(around()).toHaveLength(0);
    fireEvent.click(button('Floor'));
    expect(around()).toHaveLength(3);
  });

  it('goes with the message button to the chat, as what the game calls it', async () => {
    const onAttachAssets = vi.fn();
    await open({ onAttachAssets });
    await press([0, 3]);
    fireEvent.click(button('Attach to the chat'));
    expect(onAttachAssets).toHaveBeenCalledWith([{ id: 'map/props/crate', name: 'Crate' }]);
    await press([4, 0]);
    expect(screen.queryByRole('button', { name: 'Attach to the chat' })).toBeNull();
  });

  it('has its properties behind Edit: the way it looks, a copy, and its end', async () => {
    await open();
    tool('edit');
    await press([2, 1]);
    const facing = within(screen.getByRole('group', { name: 'Facing' }));
    expect(facing.getAllByRole('button').map(({ textContent }) => textContent)).toEqual(['N', 'E', 'S', 'W']);
    expect(facing.getByRole('button', { name: 'E' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(facing.getByRole('button', { name: 'S' }));
    expect(present().objects.right!.rotation).toBe(270);
    expect(facing.getByRole('button', { name: 'S' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(button('Copy'));
    expect(pieces()).toHaveLength(4);
    expect(selected()).not.toEqual(['right']);
    fireEvent.click(button('Delete'));
    expect(pieces()).toHaveLength(3);
    expect(selected()).toEqual([]);
    expect(screen.queryByRole('group', { name: 'Facing' })).toBeNull();
    for (let step = 0; step < 3; step += 1) fireEvent.click(button('Undo'));
    expect(present().objects).toEqual(room.objects);
  });
});

const crateKinds = {
  ...mapCategory,
  subcategories: mapCategory.subcategories.map((chip) =>
    chip.id === 'props'
      ? {
          ...chip,
          size: [0.5, 2] as [number, number],
          items: [
            { id: 'crate', label: 'Crate', asset: CRATE },
            { id: 'trap', label: 'Trapped crate', asset: CRATE },
          ],
        }
      : chip,
  ),
} as EditorCategory;

it('goes to another cell in steps, but not onto a taken one, and keeps its size', async () => {
  await open({ categories: [crateKinds] });
  tool('edit');
  await press([0, 3]);
  const x = () => screen.getByLabelText<HTMLInputElement>('Position X').value;
  /* The same order as in the arena and on a level (properties.test.tsx). */
  const rows = document.querySelectorAll('.ev .set > * .ogm-dev-control-label, .ev .set .axes, .ev .set .two button');
  const names = [...rows].map((row) => row.getAttribute('aria-label') ?? row.textContent);
  expect(names).toEqual(['Position', 'Facing', 'Size', 'Copy', 'Lock', 'Delete', 'Done']);
  fireEvent.click(button('X more'));
  fireEvent.click(button('Y less'));
  expect(present().objects.crate!.pose).toMatchObject({ x: 1, y: 2 });
  expect(x()).toBe('1');
  fireEvent.change(screen.getByRole('slider', { name: 'Size' }), { target: { value: '2' } });
  fireEvent.blur(screen.getByRole('slider', { name: 'Size' }));
  expect(present().objects.crate!.props).toEqual({ thing: { size: 2 } });
  for (let step = 0; step < 3; step += 1) fireEvent.click(button('Undo'));
  expect(present().objects).toEqual(room.objects);
});

it('is locked by its own lock, and not by the mark a save leaves on what a person changed', async () => {
  stubMap({ ...room, objects: { ...room.objects, right: { ...at(FLOOR, 2, 1), lockedBy: 'creator' } } });
  await open();
  await press([2, 1], [3, 1]);
  expect(pieces()).toContain('floor 3,1');
  tool('edit');
  await press([3, 1]);
  fireEvent.click(button('Lock'));
  expect(present().objects.right!.props).toEqual({ thing: { locked: true } });
  expect(button('X more')).toBeDisabled();
  expect(button('Delete')).toBeDisabled();
  fireEvent.click(button('Done'));
  tool('select');
  await press([3, 1], [3, 0]);
  tool('trash');
  await press([3, 1]);
  expect(pieces()).toContain('floor 3,1');
  /* Nor does a card take its cell. */
  tool('select');
  fireEvent.click(button('Rug'));
  await press([3, 1]);
  expect(pieces()).toContain('floor 3,1');
});

it('knows two cards of one asset apart', async () => {
  await open({ categories: [crateKinds] });
  fireEvent.click(button('Props'));
  fireEvent.click(button('Trapped crate'));
  await press([1, 2]);
  const items = Object.values(present().objects).map(({ asset, props }) => [asset, props?.item]);
  expect(items).toContainEqual([CRATE, 'trap']);
  tool('edit');
  await press([1, 2]);
  expect(screen.getByRole('navigation', { name: 'Breadcrumbs' })).toHaveTextContent('Trapped crate');
  await press([0, 3]);
  expect(screen.getByRole('navigation', { name: 'Breadcrumbs' })).not.toHaveTextContent('Trapped crate');
});

it('is as it was after Escape, also once the mouse is let go', async () => {
  await open();
  boxBoth();
  const mouse = pointer(canvas(), 'mouse');
  const escape = (...cells: [number, number][]) => {
    mouse.down(...middle(...cells[0]!));
    for (const cell of cells.slice(1)) mouse.move(...middle(...cell));
    fireEvent.keyDown(document.body, { key: 'Escape' });
    mouse.up(...middle(...cells.at(-1)!));
  };
  escape([1, 1], [1, 0]);
  expect(selected()).toEqual(['left', 'right']);
  tool('trash');
  escape([0, 3]);
  expect(present().objects).toEqual(room.objects);
});

const tiles = (asset: string, ...cells: string[]) =>
  Object.fromEntries(cells.map((cell) => [cell, { asset, facing: 'E' }]));

it('takes what stands in a box, and a floor of tiles only where nothing stands', async () => {
  const floor = { kind: 'tiles' as const, order: 0, tiles: tiles('ground', '1,1', '2,1', '3,1') };
  const wall = { kind: 'tiles' as const, order: 1, tiles: tiles('wall', '1,1', '2,1') };
  stubMap({ packAdapter: 'smallscaleint', layers: { floor, wall } });
  await open();
  const layers = () => useOpenMap.getState().selection.map(({ layer, cell }) => `${layer} ${cell}`);
  boxBoth();
  expect(layers()).toEqual(['wall 1,1', 'wall 2,1']);
  // Out of the box, and without the floor under them.
  await press([1, 1], [3, 0]);
  expect(Object.keys(present().layers.wall!.tiles!).sort()).toEqual(['3,0', '4,0']);
  boxBoth();
  expect(layers()).toEqual(['floor 1,1', 'floor 2,1']);
});

it('keeps its handles and its card’s name in a scene of tiles, which are known by their cells', async () => {
  const wall = { kind: 'tiles' as const, order: 1, tiles: tiles('wall', '1,1', '2,1') };
  stubMap({ packAdapter: 'smallscaleint', layers: { wall } });
  const items = [{ id: 'rampart', label: 'Rampart', asset: 'wall' }];
  await open({
    categories: [{ ...mapCategory, subcategories: [{ id: 'walls', label: 'Walls', kind: 'assets', items }] }],
  });
  await press([2, 1]);
  const mouse = pointer(canvas(), 'mouse');
  mouse.down(...middle(2, 1));
  mouse.move(...middle(3, 1));
  expect(foot()).toEqual(near(middle(3, 1)));
  mouse.up(...middle(3, 1));
  expect(Object.keys(present().layers.wall!.tiles!)).toEqual(['1,1', '3,1']);
  expect(selected()).toEqual(['3,1']);
  tool('edit');
  await press([3, 1]);
  expect(screen.getByRole('navigation', { name: 'Breadcrumbs' })).toHaveTextContent('Rampart');
});

describe('the other tools on an open map scene', () => {
  it('Trash deletes the piece that is tapped, and what is let go on it', async () => {
    await open();
    tool('trash');
    await press([0, 3]);
    expect(pieces()).toEqual(['floor 1,1', 'floor 2,1']);
    tool('select');
    const mouse = pointer(canvas(), 'mouse');
    mouse.down(...middle(1, 1));
    mouse.move(...middle(1, 0));
    document.elementFromPoint = () => document.querySelector('[data-editor-tool="trash"]');
    mouse.move(20, 200);
    mouse.up(20, 200);
    expect(pieces()).toEqual(['floor 2,1']);
    fireEvent.click(button('Undo'));
    expect(pieces()).toEqual(['floor 1,1', 'floor 2,1']);
  });

  it('Hand moves the map, and no piece', async () => {
    await open();
    tool('hand');
    const before = useOpenMap.getState().map!.view;
    await press([2, 1], [3, 1]);
    expect(useOpenMap.getState().map!.view).not.toEqual(before);
    expect(present().objects).toEqual(room.objects);
    expect(selected()).toEqual([]);
  });
});

it('takes the place of the map’s own tools, but for Save and the layers', async () => {
  await open();
  expect(screen.queryByRole('toolbar', { name: 'Tools' })).toBeNull();
  await press([2, 1]);
  expect(screen.queryByRole('toolbar', { name: 'Selected piece' })).toBeNull();
  expect(ofMap('Saved')).toBeVisible();
  fireEvent.click(ofMap('Layers'));
  // The list is where the handles of a piece would lie.
  expect(selected()).toEqual([]);
  fireEvent.click(ofMap('Objects'));
  await press([2, 1]);
  // What is hidden is not there to press, and a press beside the list closes it.
  expect(selected()).toEqual([]);
  expect(screen.queryByRole('list', { name: 'Layers' })).toBeNull();
});

it('selects nothing in the next category', async () => {
  await open({ categories: [mapCategory, { ...mapCategory, id: 'town', label: 'Town' }] });
  await press([2, 1]);
  expect(selected()).toEqual(['right']);
  fireEvent.click(button('Town'));
  expect(selected()).toEqual([]);
});

it('leaves Undo to the game in a category that has nothing to place, and in a category’s settings', async () => {
  const controls = ['dark'];
  const categories: EditorCategory[] = [
    { ...mapCategory, settings: { controls } },
    {
      id: 'rules',
      label: 'Rules',
      icon: 'sliders',
      subcategories: [{ id: 'all', label: 'All', kind: 'controls', controls }],
    },
  ];
  await open({ categories });
  await press([2, 1], [3, 1]);
  expect(button('Undo')).toBeEnabled();
  fireEvent.click(button('Rules'));
  expect(button('Undo')).toBeDisabled();
  fireEvent.click(button('Map'));
  expect(button('Undo')).toBeEnabled();
  fireEvent.click(button('Settings'));
  expect(button('Undo')).toBeDisabled();
});
