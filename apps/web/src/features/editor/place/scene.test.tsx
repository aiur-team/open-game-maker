import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { EditorCategory } from '@ogm/contracts/browser';

import { pagePoint, useOpenMap } from '../map/open-map';
import { sceneWork } from '../scenes/scene-work';
import { pointer } from '../tools/tools.testing';
import { openEditor, stubAssets } from './place.testing';
import { usePlacing } from './placing';

vi.mock('../../energy/api', () => ({ useEnergy: () => ({ data: undefined }) }));
vi.mock('../../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'creator' } }, isPending: false }),
}));
vi.mock('../SceneryThumbnail', () => ({ SceneryThumbnail: () => null }));

const FLOOR = 't1:dungeon/floor@1';
const CRATE = 't1:dungeon/crate@1';
const map: EditorCategory = {
  id: 'map',
  label: 'Map',
  icon: 'map-folded',
  canvas: 'scene',
  subcategories: [
    {
      id: 'floors',
      label: 'Floors',
      kind: 'assets',
      brush: true,
      items: [
        { id: 'floor', label: 'Floor', asset: FLOOR },
        { id: 'rug', label: 'Rug', asset: 't1:dungeon/rug@1' },
        { id: 'mark', label: 'Mark' },
      ],
    },
    { id: 'props', label: 'Props', kind: 'assets', items: [{ id: 'crate', label: 'Crate', asset: CRATE }] },
  ],
};

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 44, 400, 800));
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(800);
  stubAssets({ models: { [FLOOR]: '/floor.glb', [CRATE]: '/crate.glb' } });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const button = (name: string) => screen.getByRole('button', { name });
const canvas = () => screen.getByLabelText('Map', { selector: 'canvas' });
/** A button of the map editor itself. */
const ofMap = (name: string) =>
  within(document.querySelector<HTMLElement>('.map-editor')!).getByRole('button', { name });
const ghost = () => document.querySelector<HTMLElement>('.gst');
/** The middle of a cell on the page. The panel covers those whose x and y add up to more than 4. */
const middle = (x: number, y: number): [number, number] => {
  const { map } = useOpenMap.getState();
  const at = pagePoint(map!, map!.pack.cellCenter(present(), { x, y }));
  return [at.x, at.y];
};

/* What is drawn stays for as long as the page lives, so every test has a scene of its own. */
let scene = '';
let scenes = 0;
const drawing = () => sceneWork('game', scene).drawing!;
const present = () => drawing().history.present;
/** Each piece of the scene as `asset x,y`. */
const pieces = () =>
  Object.values(present().objects)
    .map(({ asset, pose }) => `${/\/(\w+)@/.exec(asset)![1]} ${pose.x},${pose.y}`)
    .sort();
async function openScene(props: Parameters<typeof openEditor>[0] = {}) {
  scene = `room-${(scenes += 1)}`;
  const editor = openEditor({ categories: [map], scene, ...props });
  await waitFor(() => expect(useOpenMap.getState().map).toBeDefined());
  return editor;
}
/** Clicks a cell, or drags over the map from it. */
async function press(...cells: [number, number][]) {
  const mouse = pointer(canvas(), 'mouse');
  mouse.down(...middle(...cells[0]!));
  for (const cell of cells.slice(1)) mouse.move(...middle(...cell));
  mouse.up(...middle(...cells.at(-1)!));
  await wait(50);
}

describe('a card on an open scene', () => {
  it('becomes the one selected piece on the cell that is tapped, by the asset it looks like', async () => {
    const editor = await openScene();
    fireEvent.click(button('Floor'));
    expect(button('Floor')).toHaveAttribute('aria-pressed', 'true');
    await press([1, 2]);
    expect(Object.entries(present().objects)).toEqual([
      [expect.any(String), { asset: FLOOR, layer: 'objects', pose: { x: 1, y: 2 }, rotation: 0 }],
    ]);
    expect(present().layers).toEqual({ objects: { kind: 'objects', order: 0 } });
    expect(useOpenMap.getState().selection).toEqual({
      layer: 'objects',
      cell: '1,2',
      objectId: Object.keys(present().objects)[0],
    });
    expect(screen.getByRole('toolbar', { name: 'Selected piece' })).toBeInTheDocument();
    expect(button('Floor')).toHaveAttribute('aria-pressed', 'false');
    // Nothing of it is the running game's.
    expect(editor.project).not.toHaveBeenCalled();
    expect(editor.sessionStore.getState().submit).not.toHaveBeenCalled();
    fireEvent.click(ofMap('Undo'));
    expect(pieces()).toEqual([]);
  });

  it('is carried there with its cell marked under it', async () => {
    await openScene();
    const finger = pointer(button('Floor'));
    finger.down(60, 700);
    await wait(450);
    // The spot is above the finger, and here a little beside the middle of the cell.
    const [x, y] = middle(1, 2);
    finger.move(x + 4, y + 39 + 3);
    await wait(50);
    const [wide, high] = [128, 64].map((size) => size * useOpenMap.getState().map!.view.scale) as [number, number];
    const mark = ghost()!;
    expect(parseFloat(mark.style.left)).toBeCloseTo(x);
    expect(parseFloat(mark.style.top)).toBeCloseTo(y + high / 2 - 44);
    expect(parseFloat(mark.style.width)).toBeCloseTo(wide);
    expect(mark).not.toHaveAttribute('data-refused');
    finger.up(x + 4, y + 39 + 3);
    await wait(50);
    expect(pieces()).toEqual(['floor 1,2']);
    expect(ghost()).toBeNull();
  });

  it.each([
    ['beside the scene', 'Floor', (): [number, number] => [20, 200]],
    ['under the panel', 'Floor', () => middle(2, 3)],
    ['anywhere when the scene cannot draw it', 'Rug', () => middle(2, 2)],
    ['anywhere when it looks like nothing', 'Mark', () => middle(2, 2)],
  ])('is refused %s', async (_where, name, spot) => {
    await openScene();
    fireEvent.click(button(name));
    const mouse = pointer(canvas(), 'mouse');
    mouse.move(...spot());
    await wait(50);
    expect(ghost()).toHaveAttribute('data-refused');
    mouse.down(...spot());
    mouse.up(...spot());
    await wait(50);
    expect(pieces()).toEqual([]);
    expect(button(name)).toHaveAttribute('aria-pressed', 'true');
  });

  it('shows that a tap was refused, also once the finger has left', async () => {
    await openScene();
    fireEvent.click(button('Rug'));
    const finger = pointer(canvas());
    finger.down(...middle(2, 2));
    finger.up(...middle(2, 2));
    await wait(50);
    fireEvent.pointerLeave(canvas(), { pointerType: 'touch' });
    expect(ghost()).toHaveAttribute('data-refused');
    fireEvent.pointerLeave(canvas(), { pointerType: 'mouse' });
    expect(ghost()).toBeNull();
  });

  it('is refused where there is one already, and lands where there is another', async () => {
    await openScene();
    for (const cell of [2, 2, 3]) {
      if (button('Floor').getAttribute('aria-pressed') === 'false') fireEvent.click(button('Floor'));
      await press([cell, 1]);
    }
    expect(pieces()).toEqual(['floor 2,1', 'floor 3,1']);
    fireEvent.click(button('Props'));
    fireEvent.click(button('Crate'));
    await press([2, 1]);
    expect(pieces()).toEqual(['crate 2,1', 'floor 2,1', 'floor 3,1']);
  });
});

describe('a card in hand over an open scene', () => {
  it('leaves panning to the map, by the pointer and with Hand', async () => {
    const editor = await openScene();
    const view = () => useOpenMap.getState().map!.view;
    const before = view();
    fireEvent.click(button('Floor'));
    const mouse = pointer(canvas(), 'mouse');
    mouse.move(...middle(2, 2));
    await wait(50);
    expect(ghost()).not.toBeNull();
    await press([2, 2], [1, 1]);
    expect(view().y).toBeLessThan(before.y);
    expect(ghost()).toBeNull();
    act(() => editor.sessionStore.getState().setTool('hand'));
    await press([2, 2]);
    expect(pieces()).toEqual([]);
    act(() => editor.sessionStore.getState().setTool('select'));
    await press([2, 2]);
    expect(pieces()).toEqual(['floor 2,2']);
  });

  it('is placed with the keyboard too', async () => {
    await openScene();
    fireEvent.click(button('Floor'));
    const surface = screen.getByRole('application', { name: 'Place Floor' });
    // The map takes the pointers itself.
    expect(surface).toHaveStyle({ pointerEvents: 'none' });
    vi.spyOn(surface, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 44, 400, 800));
    fireEvent.keyDown(surface, { key: 'ArrowDown' });
    fireEvent.keyDown(surface, { key: 'Enter' });
    await wait(50);
    expect(pieces()).toEqual(['floor 2,2']);
  });

  it('is put down when one of the map’s own tools is taken, or the creator goes to other cards', async () => {
    await openScene();
    fireEvent.click(button('Floor'));
    fireEvent.click(ofMap('Erase'));
    expect(button('Floor')).toHaveAttribute('aria-pressed', 'false');
    expect(ofMap('Erase')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(button('Floor'));
    expect(ofMap('Erase')).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(button('Props'));
    expect(usePlacing.getState().card).toBeUndefined();
    await press([2, 2]);
    expect(pieces()).toEqual([]);
  });

  it('goes to the scene that lies over the level', async () => {
    const editor = await openScene({ categories: [{ ...map, canvas: 'level' }] });
    fireEvent.click(button('Floor'));
    await press([1, 2]);
    expect(pieces()).toEqual(['floor 1,2']);
    expect(editor.validatePlacement).not.toHaveBeenCalled();
  });
});

describe('the brush', () => {
  const paintWith = async (name = 'Floor') => {
    fireEvent.click(button('Brush'));
    fireEvent.click(button(name));
  };

  it('paints every cell on the way as one step, and keeps the card in hand', async () => {
    await openScene();
    expect(button('Brush')).toHaveAttribute('aria-pressed', 'false');
    await paintWith();
    expect(button('Brush')).toHaveAttribute('aria-pressed', 'true');
    await press([0, 1], [0, 3], [1, 3]);
    expect(pieces()).toEqual(['floor 0,1', 'floor 0,2', 'floor 0,3', 'floor 1,3']);
    expect(button('Floor')).toHaveAttribute('aria-pressed', 'true');
    expect(useOpenMap.getState().selection).toBeUndefined();
    await press([4, 0]);
    expect(pieces()).toHaveLength(5);
    fireEvent.click(ofMap('Undo'));
    expect(pieces()).toHaveLength(4);
    fireEvent.click(ofMap('Undo'));
    expect(pieces()).toEqual([]);
  });

  it('marks the cell it is on, also where it has painted, and in red what it cannot paint', async () => {
    await openScene();
    await paintWith();
    await press([2, 2]);
    const mouse = pointer(canvas(), 'mouse');
    mouse.move(...middle(2, 2));
    await wait(50);
    // V2SceneFloors: the cell with a whole line around it, and nothing standing on it.
    expect(ghost()!.children).toHaveLength(1);
    expect(ghost()!.querySelector('polygon')).not.toHaveAttribute('stroke-dasharray');
    expect(ghost()).not.toHaveAttribute('data-refused');
    fireEvent.click(button('Rug'));
    mouse.move(...middle(1, 2));
    await wait(50);
    expect(ghost()).toHaveAttribute('data-refused');
  });

  it('takes a stroke back when a second finger comes to move the map', async () => {
    await openScene();
    await paintWith();
    await press([4, 0]);
    const [finger, second] = [pointer(canvas()), pointer(canvas(), 'touch', 2)];
    finger.down(...middle(1, 1));
    finger.move(...middle(1, 3));
    expect(pieces()).toHaveLength(4);
    second.down(...middle(3, 1));
    expect(pieces()).toEqual(['floor 4,0']);
    second.up(...middle(3, 1));
    finger.up(...middle(1, 3));
    await wait(50);
    expect(pieces()).toEqual(['floor 4,0']);
    fireEvent.click(ofMap('Undo'));
    expect(pieces()).toEqual([]);
  });

  it('belongs to the chips that declare it, and stays on from card to card', async () => {
    await openScene();
    await paintWith();
    fireEvent.click(button('Props'));
    expect(screen.queryByRole('button', { name: 'Brush' })).toBeNull();
    fireEvent.click(button('Crate'));
    await press([1, 1], [1, 3]);
    // A drag without the brush pans.
    expect(pieces()).toEqual([]);
    fireEvent.click(button('Floors'));
    expect(button('Brush')).toHaveAttribute('aria-pressed', 'true');
  });
});

it('has no cards to pick and nothing to paint until a scene is open', async () => {
  openEditor({ categories: [map] });
  expect(button('Floor')).toBeDisabled();
  expect(button('Brush')).toBeDisabled();
});

it('leaves nothing in hand when the editor closes', async () => {
  const editor = await openScene();
  fireEvent.click(button('Floor'));
  expect(useOpenMap.getState().hand).toBeDefined();
  editor.unmount();
  expect(useOpenMap.getState()).toMatchObject({ hand: undefined, map: undefined });
  expect(usePlacing.getState().card).toBeUndefined();
});
