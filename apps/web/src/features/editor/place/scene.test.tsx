import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useOpenMap } from '../map/open-map';
import { pointer } from '../tools/tools.testing';
import { openEditor } from './place.testing';
import { usePlacing } from './placing';
import {
  button,
  canvas,
  FLOOR,
  mapCategory,
  middle,
  ofMap,
  openScene,
  pieces,
  present,
  press,
  stubMap,
  wait,
} from './scene.testing';

vi.mock('../../energy/api', () => ({ useEnergy: () => ({ data: undefined }) }));
vi.mock('../../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'creator' } }, isPending: false }),
}));
vi.mock('../SceneryThumbnail', () => ({ SceneryThumbnail: () => null }));

beforeEach(() => stubMap());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const ghost = () => document.querySelector<HTMLElement>('.gst');

describe('a card on an open scene', () => {
  it('becomes the one selected piece on the cell that is tapped, by the asset it looks like', async () => {
    const editor = await openScene();
    fireEvent.click(button('Floor'));
    expect(button('Floor')).toHaveAttribute('aria-pressed', 'true');
    await press([1, 2]);
    expect(Object.entries(present().objects)).toEqual([
      [
        expect.any(String),
        { asset: FLOOR, layer: 'objects', pose: { x: 1, y: 2 }, rotation: 0, props: { item: 'floor' } },
      ],
    ]);
    expect(present().layers).toEqual({ objects: { kind: 'objects', order: 0 } });
    expect(useOpenMap.getState().selection).toEqual([
      { layer: 'objects', cell: '1,2', objectId: Object.keys(present().objects)[0] },
    ]);
    expect(screen.getByRole('toolbar', { name: 'Selected piece' })).toBeInTheDocument();
    expect(button('Floor')).toHaveAttribute('aria-pressed', 'false');
    // Nothing of it is the running game's.
    expect(editor.project).not.toHaveBeenCalled();
    expect(editor.sessionStore.getState().submit).not.toHaveBeenCalled();
    fireEvent.click(ofMap('Undo'));
    expect(pieces()).toEqual([]);
  });

  it('becomes a plain block when it has no asset yet, and is still that item', async () => {
    await openScene();
    fireEvent.click(button('Mark'));
    await press([1, 2]);
    expect(Object.values(present().objects)).toEqual([
      { asset: 'item:mark', layer: 'objects', pose: { x: 1, y: 2 }, rotation: 0, props: { item: 'mark' } },
    ]);
  });

  it('is carried there with its cell marked under it', async () => {
    await openScene();
    const finger = pointer(button('Floor'));
    finger.down(60, 700);
    await wait(450);
    // V2SceneCrypt: the spot is well above the finger, and here a little beside the middle of the cell.
    const [x, y] = middle(1, 2);
    finger.move(x + 17 + 4, y + 83 + 3);
    await wait(50);
    // The mark is a little inside the cell.
    const [wide, high] = [112, 56].map((size) => size * useOpenMap.getState().map!.view.scale) as [number, number];
    const mark = ghost()!;
    expect(parseFloat(mark.style.left)).toBeCloseTo(x);
    expect(parseFloat(mark.style.top)).toBeCloseTo(y + high / 2 - 44);
    expect(parseFloat(mark.style.width)).toBeCloseTo(wide);
    expect(mark).not.toHaveAttribute('data-refused');
    finger.up(x + 17 + 4, y + 83 + 3);
    await wait(50);
    expect(pieces()).toEqual(['floor 1,2']);
    expect(ghost()).toBeNull();
  });

  it.each([
    ['beside the scene', 'Floor', (): [number, number] => [20, 200]],
    ['under the panel', 'Floor', () => middle(2, 3)],
    ['anywhere when the scene cannot draw it', 'Rug', () => middle(2, 2)],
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
    fireEvent.click(button('Floor'));
    await press([2, 1]);
    fireEvent.click(button('Floor'));
    await press([2, 1]);
    expect(ghost()).toHaveAttribute('data-refused');
    await press([3, 1]);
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
    const editor = await openScene({ categories: [{ ...mapCategory, canvas: 'level' }] });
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
    expect(useOpenMap.getState().selection).toEqual([]);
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
  openEditor({ categories: [mapCategory] });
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
