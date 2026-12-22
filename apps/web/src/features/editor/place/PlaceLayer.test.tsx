import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { pointer } from '../tools/tools.testing';
import { arenaCategories, asset, openEditor, stubAssets } from './place.testing';

vi.mock('../../energy/api', () => ({ useEnergy: () => ({ data: undefined }) }));
vi.mock('../../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'creator' } }, isPending: false }),
}));
const stage = vi.hoisted(() => ({
  load: vi.fn(async () => undefined),
  lookFrom() {},
  duration: 10,
  render: vi.fn(),
  dispose() {},
}));
vi.mock('../../../components/glass/catalogue/animation-stage', () => ({
  AnimationStage: function AnimationStage() {
    return stage;
  },
}));

/** A model fills 40 by 80 pixels of its canvas, from (100, 20) on. */
function model(width: number, height: number) {
  const data = new Uint8ClampedArray(4 * width * height);
  for (let y = 20; y < 100; y += 1) data.fill(255, 4 * (y * width + 100), 4 * (y * width + 140));
  return { data };
}
const drawing = {
  clearRect: vi.fn(),
  drawImage: vi.fn(),
  getImageData: (_x: number, _y: number, width: number, height: number) => model(width, height),
};
beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(drawing as never);
  vi.useFakeTimers({ shouldAdvanceTime: true });
  stubAssets();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const scout = () => screen.getByRole('button', { name: 'Scout' });
const ghost = () => document.querySelector<HTMLElement>('.gst');
const held = () => document.querySelector<HTMLElement>('.ev .overlay .held');
const surface = () => screen.getByRole('application', { name: 'Place Scout' });
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
/** Rests a finger on the Scout's card until it lifts. */
async function lift(at: [number, number] = [60, 700]) {
  const finger = pointer(scout());
  finger.down(...at);
  await wait(450);
  return finger;
}
type Spot = [number, number, number];
type Editor = ReturnType<typeof openEditor>;
const nothingPlaced = ({ arena, sessionStore }: Editor) => {
  expect(arena().layout).toEqual([]);
  expect(arena().selected).toBeUndefined();
  expect(sessionStore.getState().selection).toEqual([]);
  expect(ghost()).toBeNull();
  expect(held()).toBeNull();
  expect(scout()).toHaveAttribute('aria-pressed', 'false');
};

describe('the arena', () => {
  const mix = { id: 'mix', label: 'Mix', kind: 'controls' as const, controls: [] };
  const sound = { id: 'sound', label: 'Sound', icon: 'music-note' as const, subcategories: [mix] };
  const categories = [...arenaCategories, sound];
  const category = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  const sent = ({ frame }: Editor) => frame.editorArena.mock.calls.map(([{ phase }]) => phase);

  it('is on screen while its category is open, and with it again what was placed there', async () => {
    const editor = openEditor({ categories });
    expect(sent(editor)).toEqual(['edit']);
    expect(editor.arena()).toMatchObject({ active: true, selected: undefined, layout: [] });
    fireEvent.click(scout());
    fireEvent.click(surface(), { clientX: 100, clientY: 244 });
    await wait(50);
    const { layout } = editor.arena();
    expect(layout).toHaveLength(1);
    category('Sound');
    expect(editor.arena().active).toBe(false);
    category('Arena');
    expect(sent(editor).at(-1)).toBe('close');
    editor.closed();
    expect(editor.frame.editorArena).toHaveBeenLastCalledWith({ phase: 'edit', layout });
  });

  it.each([
    ['while the game runs', { bar: { playing: true } }],
    ['while Play is not available', { bar: { disabled: true } }],
    ['for someone who can only look', { session: { readOnly: true } }],
  ])('stays shut %s', (_when, props) => {
    expect(sent(openEditor({ categories, ...props }))).toEqual([]);
  });

  it('leaves a linked scene in sight until its category is opened', () => {
    const editor = openEditor({ categories, editorSearch: 'scene=crypt' });
    expect(sent(editor)).toEqual([]);
    category('Sound');
    category('Arena');
    expect(sent(editor)).toEqual(['edit']);
  });

  it('has the picked card out of the way while it plays, and there again after a reset', async () => {
    const editor = openEditor();
    fireEvent.click(scout());
    act(() => editor.arena().play());
    expect(screen.queryByRole('application')).toBeNull();
    act(() => editor.arena().reset());
    expect(surface()).toBeInTheDocument();
  });
});

describe('a card carried by a finger', () => {
  it('lifts after a long press, folds the tools, and lands above the finger as the one selected thing', async () => {
    const editor = openEditor({ onAttachAssets: vi.fn() });
    act(() => editor.sessionStore.getState().setTool('trash'));
    const finger = await lift();
    // V2PlaceDrag: only faded in its ring, and nothing new in the header.
    expect(scout()).toHaveClass('lift');
    expect(scout()).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByRole('button', { name: 'Attach to the chat' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Select tool, show the tools' })).toBeVisible();

    finger.move(200, 283);
    // The held thing is in the middle of the finger; its spot is at its top edge, on the 400 by 800 stage at (0, 44).
    // The mark's diamond is 50 high, and has its middle on the spot.
    expect(held()).toHaveStyle({ left: '200px', top: '283px' });
    expect(ghost()).toHaveStyle({ left: '200px', top: '225px', width: '100px', height: '100px' });
    await wait(50);
    expect(editor.project).toHaveBeenLastCalledWith(0.5, 0.25, 'scout');
    expect(ghost()).not.toHaveAttribute('data-refused');

    finger.up(200, 283);
    await wait(50);
    const [thing] = editor.arena().layout;
    expect(editor.arena().layout).toEqual([{ id: thing!.id, enemy: 'scout', position: [2, 0, 3], data: { hp: 7 } }]);
    expect(editor.sessionStore.getState()).toMatchObject({ selection: [thing!.id], tool: 'select' });
    expect(editor.frame.select).toHaveBeenLastCalledWith([thing!.id]);
    expect(editor.arena().selected).toBeUndefined();
    expect(held()).toBeNull();
    expect(ghost()).toBeNull();
    expect(scout()).not.toHaveClass('lift');
    expect(screen.getByRole('button', { name: 'Collapse the tools' })).toBeVisible();
  });

  it('is still a tap’s card after the drag: its closing click picks nothing', async () => {
    const editor = openEditor();
    const finger = await lift();
    finger.move(200, 283);
    finger.up(200, 283);
    fireEvent.click(scout(), { detail: 1 });
    await wait(50);
    expect(editor.arena().selected).toBeUndefined();
    fireEvent.click(scout());
    expect(editor.arena().selected).toBe('scout');
  });

  it('scrolls the cards instead when the finger moves first', async () => {
    const editor = openEditor();
    const finger = pointer(scout());
    finger.down(60, 700);
    finger.move(60, 690);
    await wait(500);
    finger.up(60, 690);
    nothingPlaced(editor);
  });

  it('keeps the cards from scrolling once it is lifted, and the browser’s menu away', async () => {
    openEditor();
    const touch = () => {
      const event = new Event('touchmove', { bubbles: true, cancelable: true });
      scout().dispatchEvent(event);
      return event.defaultPrevented;
    };
    const finger = pointer(scout());
    finger.down(60, 700);
    expect(touch()).toBe(false);
    expect(fireEvent.contextMenu(scout())).toBe(false);
    await wait(450);
    expect(touch()).toBe(true);
    finger.cancel();
    expect(touch()).toBe(false);
    expect(fireEvent.contextMenu(scout())).toBe(true);
  });
});

describe('a card let go', () => {
  it('places nothing where the game refuses it, and its spot was red', async () => {
    const editor = openEditor({
      project: vi.fn(async (x: number): Promise<Spot | null> => (x < 0.5 ? [1, 0, 1] : null)),
    });
    const finger = await lift();
    finger.move(100, 283);
    await wait(50);
    expect(ghost()).not.toHaveAttribute('data-refused');
    finger.move(300, 283);
    await wait(50);
    expect(ghost()).toHaveAttribute('data-refused');
    finger.up(300, 283);
    await wait(50);
    nothingPlaced(editor);
    expect(editor.arena().error).toBeUndefined();
  });

  it.each([
    ['the panel', (finger: ReturnType<typeof pointer>) => finger.up(200, 700)],
    ['nowhere, because the system took the touch', (finger: ReturnType<typeof pointer>) => finger.cancel()],
    ['nowhere, because Escape was pressed', () => fireEvent.keyDown(document.body, { key: 'Escape' })],
    ['nowhere, because the page lost the focus', () => fireEvent.blur(window)],
  ])('goes back when that is over %s', async (_where, letGo) => {
    const editor = openEditor();
    const finger = await lift();
    finger.move(200, 283);
    letGo(finger);
    await wait(50);
    nothingPlaced(editor);
  });

  it('is not selected any more when the game’s own arena refuses it after all', async () => {
    const editor = openEditor();
    const finger = await lift();
    finger.move(200, 283);
    finger.up(200, 283);
    await wait(50);
    expect(editor.sessionStore.getState().selection).toHaveLength(1);
    editor.refuse();
    expect(editor.arena().layout).toEqual([]);
    expect(editor.sessionStore.getState().selection).toEqual([]);
    expect(editor.frame.select).toHaveBeenLastCalledWith([]);
  });

  it('asks the game one question at a time, and then about where the card is now', async () => {
    const answers: (() => void)[] = [];
    const project = vi.fn(() => new Promise<Spot>((resolve) => answers.push(() => resolve([0, 0, 0]))));
    openEditor({ project });
    const finger = await lift([100, 283]);
    for (const x of [120, 140, 160]) finger.move(x, 283);
    expect(project).toHaveBeenCalledTimes(1);
    await act(async () => answers[0]!());
    await wait(50);
    expect(project).toHaveBeenCalledTimes(2);
    expect(project).toHaveBeenLastCalledWith(0.4, 0.25, 'scout');
  });
});

it('a mouse drags a card at once and points at the spot itself', async () => {
  const editor = openEditor({ size: 'desktop' });
  const mouse = pointer(scout(), 'mouse');
  mouse.down(360, 300);
  // The press takes the focus from where it was.
  fireEvent.blur(screen.getByRole('button', { name: 'Chief' }));
  mouse.move(357, 300);
  expect(held()).toBeNull();
  mouse.move(100, 244);
  expect(held()).toHaveStyle({ left: '100px', top: '283px' });
  mouse.up(100, 244);
  await wait(50);
  expect(editor.project).toHaveBeenLastCalledWith(0.25, 0.25, 'scout');
  expect(editor.arena().layout).toHaveLength(1);
});

describe('a picked card', () => {
  it('lands where the canvas is tapped, once however often', async () => {
    const editor = openEditor();
    fireEvent.click(scout());
    fireEvent.click(surface(), { clientX: 200, clientY: 244 });
    fireEvent.click(surface(), { clientX: 200, clientY: 244 });
    await wait(50);
    expect(editor.project).toHaveBeenLastCalledWith(0.5, 0.25, 'scout');
    expect(editor.arena().layout).toHaveLength(1);
    expect(editor.sessionStore.getState().selection).toEqual([editor.arena().layout[0]!.id]);
    expect(screen.queryByRole('application')).toBeNull();
    expect(scout()).toHaveAttribute('aria-pressed', 'false');
  });

  it('stays in hand over a red spot when the game refuses the tap', async () => {
    const project = vi.fn(async (): Promise<Spot | null> => null);
    const editor = openEditor({ project });
    fireEvent.click(scout());
    fireEvent.click(surface(), { clientX: 200, clientY: 244 });
    await wait(50);
    expect(editor.arena()).toMatchObject({ layout: [], selected: 'scout', error: undefined });
    expect(ghost()).toHaveAttribute('data-refused');
    project.mockResolvedValue([1, 0, 1]);
    fireEvent.click(surface(), { clientX: 100, clientY: 244 });
    await wait(50);
    expect(editor.arena().layout).toHaveLength(1);
  });

  it('can land where the game refused it before', async () => {
    const project = vi.fn(async (): Promise<Spot | null> => null);
    const editor = openEditor({ project });
    fireEvent.click(scout());
    vi.spyOn(surface(), 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 44, 400, 800));
    fireEvent.keyDown(surface(), { key: 'ArrowRight' });
    await wait(50);
    expect(ghost()).toHaveAttribute('data-refused');
    // Something else in the arena changes, and the spot is asked about again by itself.
    project.mockResolvedValue([1, 0, 1]);
    act(() => editor.arena().remove('a thing on that spot'));
    await wait(50);
    expect(ghost()).not.toHaveAttribute('data-refused');

    project.mockResolvedValueOnce(null);
    fireEvent.keyDown(surface(), { key: 'ArrowRight' });
    await wait(50);
    expect(ghost()).toHaveAttribute('data-refused');
    fireEvent.keyDown(surface(), { key: 'Enter' });
    await wait(50);
    expect(editor.arena().layout).toHaveLength(1);
  });

  it('follows the mouse and the arrow keys, and Enter places it', async () => {
    const editor = openEditor();
    fireEvent.click(scout());
    vi.spyOn(surface(), 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 44, 400, 800));
    const border = vi.spyOn(editor.stage, 'clientLeft', 'get').mockReturnValue(3);
    fireEvent.pointerMove(surface(), { pointerType: 'mouse', clientX: 40, clientY: 84 });
    expect(ghost()).toHaveStyle({ left: '37px', top: '65px' });
    fireEvent.pointerLeave(surface());
    expect(ghost()).toBeNull();
    border.mockRestore();
    fireEvent.keyDown(surface(), { key: 'ArrowRight' });
    expect(parseFloat(ghost()!.style.left)).toBeCloseTo(220);
    expect(parseFloat(ghost()!.style.top)).toBeCloseTo(425);
    fireEvent.keyDown(surface(), { key: 'Enter' });
    await wait(50);
    expect(editor.project).toHaveBeenLastCalledWith(0.55, 0.5, 'scout');
    expect(editor.arena().layout).toHaveLength(1);
  });

  it('lets Hand move the picture under it, and cannot land beside the picture', async () => {
    const editor = openEditor();
    fireEvent.click(scout());
    expect(surface()).not.toHaveStyle({ pointerEvents: 'none' });
    act(() => editor.sessionStore.getState().setTool('hand'));
    expect(surface()).toHaveStyle({ pointerEvents: 'none' });
    act(() => editor.sessionStore.getState().setTool('select'));

    const picture = document.createElement('div');
    picture.className = 'game-frame';
    picture.getBoundingClientRect = () => new DOMRect(200, 44, 400, 800);
    editor.stage.append(picture);
    fireEvent.click(surface(), { clientX: 199, clientY: 244 });
    await wait(50);
    expect(ghost()).toHaveAttribute('data-refused');
    expect(editor.project).not.toHaveBeenCalled();
    fireEvent.click(surface(), { clientX: 300, clientY: 244 });
    await wait(50);
    expect(editor.project).toHaveBeenLastCalledWith(0.25, 0.25, 'scout');
    expect(editor.arena().layout).toHaveLength(1);
  });
});

it('puts a picked card down with Escape, but not from the chat, whose message box is in a shadow root', () => {
  const editor = openEditor();
  fireEvent.click(scout());
  const chat = document.body.appendChild(document.createElement('div'));
  const box = chat.attachShadow({ mode: 'open' }).appendChild(document.createElement('textarea'));
  fireEvent.keyDown(box, { key: 'Escape', composed: true });
  expect(scout()).toHaveAttribute('aria-pressed', 'true');
  chat.remove();
  fireEvent.keyDown(document.body, { key: 'Escape' });
  nothingPlaced(editor);
});

describe('what is in hand', () => {
  const orc = asset('t1:dungeon/scout@1', 'Goblin scout', {
    kind: 'model',
    rigId: 'rig-1',
    previews: { thumb: '/api/catalog/media/scout.webp', source: '/api/catalog/media/scout.glb' },
  });

  /** The arena whose Scout is declared like this. */
  const withScout = (scout: object) => {
    const [arena] = arenaCategories;
    const [monsters, ...chips] = arena!.subcategories;
    const items = [{ id: 'scout', label: 'Scout', ...scout }];
    return [{ ...arena!, subcategories: [{ ...monsters!, items } as typeof monsters & object, ...chips] }];
  };

  it.each([
    ['of the catalogue’s own', orc.id],
    ['of what the game made its own from', 't3:cellar/model/scout'],
  ])('is the model %s, without its picture’s ground, in its idle clip', async (_whose, id) => {
    stubAssets({ assets: [orc], originals: { 't3:cellar/model/scout': [orc.id] } });
    const answer = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (input, init) =>
      String(input).includes('kind=animation')
        ? Response.json({
            assets: [
              asset('t1:dungeon/moves@1', 'Moves', {
                kind: 'animation',
                targetRigId: 'rig-1',
                previews: { source: '/api/catalog/media/moves.glb' },
                clips: [
                  { name: 'Run', duration_s: 1 },
                  { name: 'Idle_A', duration_s: 1, canonical: 'idle' },
                ],
              }),
            ],
            facets: {},
            nextCursor: null,
          })
        : answer(input, init),
    );
    openEditor({ categories: withScout({ asset: id }) });
    await waitFor(() => expect(scout().querySelector('img')).not.toBeNull());
    const finger = await lift();
    finger.move(200, 283);
    await waitFor(() => expect(held()!.querySelector('canvas')).not.toBeNull());
    expect(held()!.querySelector('img')).toBeNull();
    expect(stage.load).toHaveBeenLastCalledWith(
      expect.stringMatching(/moves\.glb$/),
      'Idle_A',
      expect.stringMatching(/scout\.glb$/),
    );
    // It is as large as what there is to see in the whole clip, with the air of the boards' pictures.
    expect(stage.render).toHaveBeenCalledWith(stage.duration, true);
    expect(held()!.querySelector('canvas')).toMatchObject({ width: 48, height: 88 });
    drawing.drawImage.mockClear();
    await wait(100);
    expect(stage.render.mock.lastCall).toEqual([expect.any(Number), true]);
    expect(drawing.drawImage).toHaveBeenLastCalledWith(expect.anything(), -96, -16);
  });

  it('is the sprite’s own idle frames, cut from the sheet however large it is served', async () => {
    vi.stubGlobal(
      'Image',
      class {
        src = '';
        naturalWidth = 3 * (2 * 1 + 4 * 16 + 3 * 2);
        decode = async () => {};
      },
    );
    stubAssets({
      assets: [
        asset('t1:dungeon/scout@1', 'Goblin scout', {
          previews: { thumb: '/api/catalog/media/scout.webp', sheet: '/api/catalog/media/sheet.webp' },
          sprite: {
            sheet: { frame_w: 16, frame_h: 24, cols: 4, rows: 2, spacing_px: 2, margin_px: 1 },
            animations: [
              { name: 'run', frames: [0, 1], fps: 8 },
              { name: 'Idle', frames: [5], fps: 4 },
            ],
          },
        }),
      ],
    });
    openEditor();
    await waitFor(() => expect(scout().querySelector('img')).not.toBeNull());
    await lift();
    await waitFor(() => expect(held()!.querySelector('canvas.px')).not.toBeNull());
    // Frame 5 is the second of the second row: (1 + 18, 1 + 26), three times enlarged.
    expect(drawing.drawImage).toHaveBeenLastCalledWith(expect.anything(), 57, 81, 48, 72, 0, 0, 16, 24);
  });

  it('is the picture the game gives of it, not the model it was made from', async () => {
    stubAssets({ assets: [orc], originals: { 't3:cellar/model/scout': [orc.id] } });
    openEditor({ categories: withScout({ asset: 't3:cellar/model/scout', thumbnail: '/media/scout.webp' }) });
    await lift();
    await wait(100);
    expect(held()!.querySelector('img')).toHaveAttribute('src', '/media/scout.webp');
    expect(stage.load).not.toHaveBeenCalled();
    // One that does not load leaves the icon in hand, as on its card.
    fireEvent.error(held()!.querySelector('img')!);
    expect(held()!.querySelector('img')).toBeNull();
    expect(held()!.querySelector('svg')).not.toBeNull();
  });

  it('is the chip’s icon for a thing without a picture', async () => {
    openEditor();
    await lift();
    expect(held()!.querySelector('svg')).not.toBeNull();
    expect(held()!.querySelector('img, canvas')).toBeNull();
  });
});
