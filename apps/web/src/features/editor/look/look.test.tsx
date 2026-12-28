import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ControlDecl, DesignDoc, EditorCommand, EditorPreset } from '@ogm/contracts/browser';

const api = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/api/client', async (actual) => ({ ...(await actual<object>()), api }));

import type { GameFrameController, Hd2dReport } from '../frame';
import type { Hd2dDoc } from '../hd2d/controls';
import { renderEditor } from '../shell/shell.testing';
import Look from '../slots/look';
import { createIntent, type EditorIntent } from '../transactions';
import { SAVED_LOOK_MS } from './SplitButton';

const declare = (id: string, label: string, widget: unknown, value: unknown) =>
  ({ id, label, scope: 'global', path: `/globals/${id}`, widget, default: value }) as unknown as ControlDecl;
const zoom = declare('look.zoom', 'Zoom', { kind: 'slider', min: 0.5, max: 2, step: 0.1 }, 1);
const pixels = declare('look.pixels', 'Pixels', { kind: 'toggle' }, true);
const light = declare('look.scenes', 'Light', { kind: 'hd2d' }, {});

const forest: Hd2dDoc = {
  version: 1,
  lighting: {
    ambient: { color: '#ffffff', intensity: 0.5 },
    shafts: { direction: 1.1, color: '#ffd77a', intensity: 0.4, count: 5, cycle: 8, when: { weather: ['clear'] } },
  },
  focus: { mode: 'depthBands', target: 'player', smoothing: 0.15, strength: 0.6, range: 0.25 },
  atmosphere: {},
  particles: { emitters: [], wind: { direction: [1, 0, 0], strength: 1, seed: 1 } },
};
const warm = (temperature: number): Hd2dDoc => ({
  ...forest,
  lighting: { ...forest.lighting, grade: { temperature, saturation: 1, contrast: 1 } },
});
const report: Hd2dReport = { doc: forest, id: 'forest', base: forest, weather: 'clear' };
const golden = {
  ...{ id: 'golden', label: 'Golden hour', values: { 'look.zoom': 1.1 } },
  hd2d: { lighting: { ambient: { intensity: 0.8 } } },
} as EditorPreset;
const design = (globals: Record<string, unknown>) => ({ schemaVersion: 1, globals, entities: {} }) as DesignDoc;

/* requestAnimationFrame by hand: a light is sent once a frame. */
let frames: FrameRequestCallback[] = [];
const nextFrame = () =>
  act(() => {
    for (const callback of frames.splice(0)) callback(0);
  });

type Options = {
  hd2d?: Hd2dReport;
  declared?: ControlDecl[];
  presets?: EditorPreset[];
  globals?: Record<string, unknown>;
  shipped?: Record<string, unknown>;
  saves?: boolean;
};
/** The look chip open, over a session that takes each change at once and a running game. */
function openLook({
  hd2d,
  declared = [zoom, pixels, light],
  presets = [],
  globals = {},
  shipped = {},
  saves = true,
}: Options = {}) {
  const applyHd2d = vi.fn<(doc: Hd2dDoc, weather?: string) => void>();
  const applyDesign = vi.fn();
  const captureLook = vi.fn(async (): Promise<string | undefined> => 'data:image/png;base64,saved');
  const compareRoot = document.body.appendChild(document.createElement('div'));
  const running = { hd2d };
  const intents: EditorIntent[] = [];
  const take = (intent: EditorIntent) => {
    intents.push(intent);
    if (!saves) return;
    const { headRev } = editor.sessionStore.getState();
    act(() => editor.sessionStore.setState({ doc: intent.doc, headRev: headRev + 1 }));
    editor.update();
  };
  const now = () => editor.sessionStore.getState().doc;
  const onPanelRevert = vi.fn();
  const editor = renderEditor({
    categories: [
      {
        ...{ id: 'world', label: 'World', icon: 'sun' },
        subcategories: [
          { id: 'light', label: 'Light', kind: 'look', controls: ['look.zoom', 'look.pixels'], presets },
          { id: 'other', label: 'Other', kind: 'controls', controls: [] },
        ],
      },
    ],
    manifest: { controls: declared } as never,
    slots: { look: Look },
    session: {
      doc: design(globals),
      edit: async (make: (doc: DesignDoc) => EditorIntent | undefined) => {
        const intent = make(now());
        if (intent) take(intent);
      },
    } as never,
    defaults: design(shipped),
    frame: { applyHd2d, applyDesign, state: () => running } as unknown as GameFrameController,
    onCommand: (command: EditorCommand) => take(createIntent(now(), [command], 'Changed')),
    ...{ onPanelRevert, onPanelSave: vi.fn(), captureLook, compareRoot },
  });
  return { ...editor, applyHd2d, applyDesign, captureLook, compareRoot, intents, now, onPanelRevert, running };
}
const slider = (name: string) => screen.getByRole<HTMLInputElement>('slider', { name });
const button = (name: string) => screen.getByRole('button', { name });
const tab = (name: string) =>
  fireEvent.click(within(screen.getByRole('group', { name: 'Light' })).getByRole('button', { name }));
const drag = (name: string, values: number[]) => {
  fireEvent.pointerDown(slider(name));
  for (const value of values) fireEvent.change(slider(name), { target: { value: String(value) } });
};

beforeEach(() => {
  frames = [];
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  api.mockImplementation(async (url: string, { method = 'GET', json = {} } = {}) => {
    if (!url.includes('/editor/saved/preset')) return { sources: [] };
    return method === 'GET' ? { saved: [] } : { id: 'own', createdBy: 'me', updatedAt: '2026-12-01', ...json };
  });
});
afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the light of the running scene', () => {
  it('saves a drag of twenty moves once, and shows the game one of them a frame', () => {
    const { applyHd2d, intents, now } = openLook({ hd2d: report });
    drag(
      'Warmth',
      Array.from({ length: 20 }, (_, index) => (index % 2 ? 0.4 : 0.35)),
    );
    expect(applyHd2d).not.toHaveBeenCalled();
    nextFrame();
    expect(applyHd2d).toHaveBeenCalledExactlyOnceWith(warm(0.4), 'clear');
    expect(slider('Warmth').value).toBe('0.4');
    expect(intents).toHaveLength(0);
    fireEvent.pointerUp(slider('Warmth'));
    expect(intents).toHaveLength(1);
    expect(now().globals).toEqual({ 'look.scenes': { forest: warm(0.4) } });
    nextFrame();
    expect(applyHd2d).toHaveBeenCalledTimes(1);
  });

  it('keeps the light of the other scenes', () => {
    const { now } = openLook({ hd2d: report, globals: { 'look.scenes': { cave: warm(1) } } });
    drag('Warmth', [0.4]);
    fireEvent.pointerUp(slider('Warmth'));
    expect(now().globals['look.scenes']).toEqual({ cave: warm(1), forest: warm(0.4) });
  });

  it('follows Undo, and what the design has when the panel opens', () => {
    const { sessionStore, update } = openLook({ hd2d: report, globals: { 'look.scenes': { forest: warm(0.4) } } });
    expect(slider('Warmth').value).toBe('0.4');
    act(() => sessionStore.setState({ doc: design({}) }));
    update();
    expect(slider('Warmth').value).toBe('0');
    expect(screen.queryByRole('button', { name: 'Reset Warmth' })).toBeNull();
  });

  it('puts the game back when a drag ends where it began', () => {
    const { applyHd2d, intents } = openLook({ hd2d: report });
    drag('Ambient', [0.7]);
    nextFrame();
    fireEvent.change(slider('Ambient'), { target: { value: '0.5' } });
    fireEvent.pointerUp(slider('Ambient'));
    nextFrame();
    expect(applyHd2d.mock.lastCall?.[0]).toEqual(forest);
    expect(intents).toHaveLength(0);
  });

  it('gives the game its light back when a save is refused', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { applyHd2d } = openLook({ hd2d: report, saves: false });
    drag('Warmth', [0.4]);
    nextFrame();
    fireEvent.pointerUp(slider('Warmth'));
    await act(() => vi.advanceTimersByTimeAsync(10));
    nextFrame();
    expect(slider('Warmth').value).toBe('0');
    expect(applyHd2d.mock.lastCall?.[0]).toEqual(forest);
  });

  it('puts one part back, and takes the change off with the last one', () => {
    const { now, onPanelRevert } = openLook({ hd2d: report });
    drag('Warmth', [0.4]);
    fireEvent.pointerUp(slider('Warmth'));
    drag('Ambient', [0.9]);
    fireEvent.pointerUp(slider('Ambient'));
    fireEvent.click(button('Reset Ambient'));
    expect(now().globals['look.scenes']).toEqual({ forest: warm(0.4) });
    fireEvent.click(button('Reset Warmth'));
    expect(onPanelRevert.mock.lastCall?.[0]).toMatchObject([{ context: { control: { id: 'look.scenes' } } }]);
  });
});

describe('the rows of the light', () => {
  it('switches sun shafts off and on again as they were', () => {
    const { now } = openLook({ hd2d: report });
    tab('Sun shafts');
    fireEvent.click(screen.getByRole('switch', { name: 'Sun shafts' }));
    expect((now().globals['look.scenes'] as { forest: Hd2dDoc }).forest.lighting.shafts).toBeUndefined();
    expect(screen.queryByRole('slider', { name: 'Brightness' })).toBeNull();
    fireEvent.click(screen.getByRole('switch', { name: 'Sun shafts' }));
    /* The build has this light, so the design needs none. */
    expect(now().globals['look.scenes']).toEqual({});
    expect(slider('Brightness').value).toBe('0.4');
  });

  it('previews a weather without saving it, and saves which ones let the shafts through', () => {
    const { applyHd2d, intents, now } = openLook({ hd2d: report });
    tab('Weather');
    const preview = within(screen.getByRole('group', { name: 'Preview' }));
    fireEvent.click(preview.getByRole('button', { name: 'Rain' }));
    nextFrame();
    expect(applyHd2d).toHaveBeenCalledExactlyOnceWith(forest, 'rain');
    expect(preview.getByRole('button', { name: 'Rain' })).toHaveAttribute('aria-pressed', 'true');
    expect(intents).toHaveLength(0);
    fireEvent.click(within(screen.getByRole('group', { name: 'Shafts in' })).getByRole('button', { name: 'Rain' }));
    const { forest: saved } = now().globals['look.scenes'] as { forest: Hd2dDoc };
    expect(saved.lighting.shafts?.when?.weather).toEqual(['clear', 'rain']);
  });

  it('shows no light for a scene without a name, or a game that cannot keep it', () => {
    const { unmount } = openLook({ hd2d: { doc: forest, weather: 'clear' } });
    expect(screen.queryByRole('group', { name: 'Light' })).toBeNull();
    expect(screen.queryByRole('slider', { name: 'Warmth' })).toBeNull();
    unmount();
    openLook({ hd2d: report, declared: [zoom, pixels] });
    expect(screen.queryByRole('slider', { name: 'Warmth' })).toBeNull();
    expect(slider('Zoom')).toBeVisible();
  });
});

it('shows a game without such a light its own settings, with Compare and Save as default', () => {
  const { applyDesign, shell } = openLook({ globals: { 'look.zoom': 1.5 }, declared: [zoom, pixels] });
  expect(screen.getAllByRole('slider')).toHaveLength(1);
  expect(screen.getByRole('switch', { name: 'Pixels' })).toBeChecked();
  expect(screen.queryByRole('button', { name: /side by side/u })).toBeNull();
  fireEvent.pointerDown(button('Compare'), { button: 0 });
  expect(applyDesign.mock.lastCall?.[1].globals['look.zoom']).not.toBe(1.5);
  fireEvent.pointerUp(window);
  fireEvent.click(button('Save as default'));
  expect(shell.onPanelSave).toHaveBeenCalledOnce();
});

it('compares the light and the settings together', () => {
  const { applyDesign } = openLook({
    hd2d: report,
    globals: { 'look.zoom': 1.5, 'look.scenes': { forest: warm(0.4) } },
    shipped: { 'look.zoom': 1.2, 'look.scenes': { forest: warm(-0.2) } },
  });
  expect(slider('Warmth').value).toBe('0.4');
  fireEvent.pointerDown(button('Compare'), { button: 0 });
  expect(applyDesign.mock.lastCall?.[1].globals).toEqual({
    'look.zoom': 1.2,
    'look.scenes': { forest: warm(-0.2) },
  });
  expect(slider('Warmth')).toMatchObject({ value: '-0.2', disabled: true });
  expect(slider('Zoom')).toMatchObject({ value: '1.2' });
  fireEvent.pointerUp(window);
  expect(slider('Warmth')).toMatchObject({ value: '0.4', disabled: false });
});

describe('the looks', () => {
  it('sets the light and the values of one as one step', async () => {
    const { intents, now } = openLook({ hd2d: report, presets: [golden] });
    const look = within(screen.getByRole('group', { name: 'Presets' })).getByRole('button', { name: 'Golden hour' });
    expect(look).toHaveAttribute('aria-pressed', 'false');
    await act(async () => void fireEvent.click(look));
    expect(intents).toHaveLength(1);
    expect(intents[0]!.commands).toHaveLength(2);
    expect(now().globals).toEqual({
      'look.zoom': 1.1,
      'look.scenes': {
        forest: { ...forest, lighting: { ...forest.lighting, ambient: { color: '#ffffff', intensity: 0.8 } } },
      },
    });
    expect(look).toHaveAttribute('aria-pressed', 'true');
    drag('Ambient', [0.6]);
    fireEvent.pointerUp(slider('Ambient'));
    expect(look).toHaveAttribute('aria-pressed', 'false');
  });

  it('keeps the whole light in one of the creator’s own', async () => {
    openLook({ hd2d: report, globals: { 'look.scenes': { forest: warm(0.4) } } });
    await waitFor(() => expect(button('Keep this look')).toBeEnabled());
    fireEvent.click(button('Keep this look'));
    fireEvent.change(screen.getByRole('textbox', { name: 'Preset name' }), { target: { value: 'Dusk' } });
    fireEvent.click(button('Save'));
    const own = await screen.findByRole('button', { name: 'Dusk' });
    expect(api.mock.calls.find(([, options]) => options?.method === 'POST')?.[1].json).toEqual({
      ...{ list: 'world/light', label: 'Dusk' },
      body: { values: { 'look.zoom': 1, 'look.pixels': true }, lights: { forest: warm(0.4) } },
    });
    expect(own).toHaveAttribute('aria-pressed', 'true');
  });
});

describe('saved and now, side by side', () => {
  it('takes the picture while the game has the saved values, and goes when there is nothing to compare', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { applyDesign, captureLook, compareRoot, sessionStore, update } = openLook({
      hd2d: report,
      globals: { 'look.scenes': { forest: warm(0.4) } },
    });
    const split = button('Saved and now, side by side');
    fireEvent.click(split);
    expect(applyDesign.mock.lastCall?.[1].globals['look.scenes']).toEqual({});
    expect(captureLook).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(SAVED_LOOK_MS));
    expect(captureLook).toHaveBeenCalledExactlyOnceWith(true);
    expect(applyDesign.mock.lastCall?.[1].globals['look.scenes']).toEqual({ forest: warm(0.4) });
    expect(compareRoot.querySelector('img')).toHaveAttribute('src', 'data:image/png;base64,saved');
    expect(split).toHaveAttribute('aria-pressed', 'true');
    act(() => sessionStore.setState({ doc: design({}) }));
    update();
    expect(compareRoot.querySelector('.dev-compare')).toBeNull();
    expect(split).toBeDisabled();
  });

  it('shows no picture of the look now as the saved one', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { compareRoot } = openLook({ hd2d: report, globals: { 'look.scenes': { forest: warm(0.4) } } });
    fireEvent.click(button('Saved and now, side by side'));
    /* A second finger lets go, which ends Compare. */
    fireEvent.pointerUp(window);
    await act(() => vi.advanceTimersByTimeAsync(SAVED_LOOK_MS));
    expect(compareRoot.querySelector('.dev-compare')).toBeNull();
    expect(button('Saved and now, side by side')).toBeEnabled();
  });
});
