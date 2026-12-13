import { afterEach, expect, it, vi } from 'vitest';

import type { GameFrameOptions } from '@gm/host';
import type { DesignDoc, GameManifest, SaveData } from '@ogm/contracts/browser';

import { startGamepadPoller } from '../../lib/input/gamepad';
import { hidesHostPause, mountGameFrame, type GameFrameState, type MountGameFrameOptions } from './frame';

afterEach(() => document.body.replaceChildren());

function mount(
  onPauseRequest: (() => void) | null = vi.fn(),
  onRootRequest = vi.fn(),
  allowGamepadBack?: () => boolean,
  startupRestore?: MountGameFrameOptions['startupRestore'],
) {
  const listeners = new Map<string, (payload: never) => void>();
  const stops = new Map<string, () => void>();
  const frame = {
    bridge: { dropped: 0 },
    on: vi.fn((type: string, callback: (payload: never) => void) => {
      listeners.set(type, callback);
      const stop = vi.fn();
      stops.set(type, stop);
      return stop;
    }),
    setMode: vi.fn(),
    setSettings: vi.fn(),
    send: vi.fn(),
    restoreSave: vi.fn(async (save: SaveData<unknown>) => save),
    dispose: vi.fn(),
  };
  const states: GameFrameState[] = [];
  let options: GameFrameOptions | undefined;
  const controller = mountGameFrame({
    container: document.createElement('div'),
    gamesOrigin: 'http://127.0.0.1:10001',
    gameId: 'game',
    buildId: 'build',
    mode: 'play',
    hostBack: true,
    allowGamepadBack,
    onRootRequest,
    startupRestore,
    design: { rev: 0, doc: {} as DesignDoc },
    create: (value) => {
      options = value;
      return frame;
    },
    onState: (state) => states.push(state),
    ...(onPauseRequest ? { onPauseRequest } : {}),
  });
  expect(options?.capabilities).toContain('host.back');
  expect(options?.capabilities.includes('host.pause')).toBe(onPauseRequest !== null);
  expect(options?.capabilities.includes('host.menuResume')).toBe(onPauseRequest !== null);
  options?.onReady?.({ id: 'blobs', title: 'Blobs', inputs: { actions: {} } } as GameManifest, [], !!startupRestore);
  const tell = (visible: boolean) => listeners.get('host.pause.visible')?.({ visible } as never);
  const tellBack = (enabled: boolean, label?: string) => listeners.get('host.back')?.({ enabled, label } as never);
  const requestPause = () => listeners.get('host.pause')?.({} as never);
  const requestRoot = () => listeners.get('host.root')?.({} as never);
  return {
    controller,
    states,
    stops,
    tell,
    tellBack,
    frame,
    requestPause,
    onPauseRequest,
    options,
    requestRoot,
    onRootRequest,
  };
}

it('relays pause requests only while the frame is mounted', () => {
  const unsupported = mount(null);
  expect(unsupported.options?.capabilities).not.toContain('host.pause');
  unsupported.controller.dispose();
  const { controller, requestPause, onPauseRequest, stops } = mount();
  requestPause();
  expect(onPauseRequest).toHaveBeenCalledOnce();
  controller.dispose();
  expect(stops.get('host.pause')).toHaveBeenCalledOnce();
  requestPause();
  expect(onPauseRequest).toHaveBeenCalledOnce();
});

it('relays the controller system pause through the mounted frame pause handler', () => {
  const { controller, onPauseRequest, options } = mount();
  options!.onSystemButton!('pause', { deviceIndex: 0, button: 'start' });
  expect(onPauseRequest).toHaveBeenCalledOnce();
  controller.dispose();
  options!.onSystemButton!('pause', { deviceIndex: 0, button: 'start' });
  expect(onPauseRequest).toHaveBeenCalledOnce();
});

it('does not open pause again if the app already handled the same Start press as Escape', () => {
  const { controller, onPauseRequest, options } = mount();
  const buttons = Array.from({ length: 17 }, (_, i) => ({ pressed: i === 9, value: Number(i === 9) }));
  const callbacks: FrameRequestCallback[] = [];
  const focused = document.createElement('button');
  document.body.append(focused);
  focused.focus();
  const escape = vi.fn((event: KeyboardEvent) => event.preventDefault());
  focused.addEventListener('keydown', escape, { once: true });
  vi.stubGlobal('navigator', { getGamepads: () => [{ index: 0, buttons, axes: [] }] });
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => callbacks.push(callback));
  const stop = startGamepadPoller();
  try {
    callbacks.shift()!(0);
    expect(escape.mock.calls[0]?.[0].key).toBe('Escape');
    options!.onSystemButton!('pause', { deviceIndex: 0, button: 'start' });
    expect(onPauseRequest).not.toHaveBeenCalled();

    buttons[9] = { pressed: false, value: 0 };
    callbacks.shift()!(16);
    buttons[9] = { pressed: true, value: 1 };
    callbacks.shift()!(32);
    options!.onSystemButton!('pause', { deviceIndex: 0, button: 'start' });
    expect(onPauseRequest).toHaveBeenCalledOnce();
  } finally {
    stop();
    vi.unstubAllGlobals();
    controller.dispose();
  }
});

it('sends a controller system Back only while both the game and embedding surface allow it', () => {
  let menuOpen = false;
  const { controller, frame, options, tellBack } = mount(vi.fn(), vi.fn(), () => !menuOpen);
  const pressBack = () => options!.onSystemButton!('back', { deviceIndex: 0, button: 'select' });
  pressBack();
  expect(frame.send).not.toHaveBeenCalledWith('navigation.back', {});
  tellBack(true);
  menuOpen = true;
  pressBack();
  expect(frame.send).not.toHaveBeenCalledWith('navigation.back', {});
  menuOpen = false;
  pressBack();
  expect(frame.send.mock.calls.filter(([type]) => type === 'navigation.back')).toEqual([['navigation.back', {}]]);
  tellBack(false);
  pressBack();
  controller.dispose();
  pressBack();
  expect(frame.send.mock.calls.filter(([type]) => type === 'navigation.back')).toHaveLength(1);
});

it('holds the controller system Back until the startup save has restored', async () => {
  const save = { saveSchemaVersion: 1, data: {} };
  let finishRead!: (result: SaveData<unknown>) => void;
  const read = new Promise<SaveData<unknown>>((resolve) => (finishRead = resolve));
  const { controller, frame, options, tellBack } = mount(vi.fn(), vi.fn(), undefined, () => read);
  const pressBack = () => options!.onSystemButton!('back', { deviceIndex: 0, button: 'select' });
  try {
    tellBack(true);
    pressBack();
    expect(frame.send).not.toHaveBeenCalledWith('navigation.back', {});

    finishRead(save);
    await vi.waitFor(() => expect(controller.state().bridgeState).toBe('ready'));
    expect(frame.restoreSave).toHaveBeenCalledWith(save, { allowLegacyAck: true });
    pressBack();
    expect(frame.send).toHaveBeenCalledWith('navigation.back', {});
  } finally {
    finishRead(save);
    controller.dispose();
  }
});

it('forwards the host menu resume to the game', () => {
  const { controller, frame } = mount();
  controller.menuResume?.();
  expect(frame.send).toHaveBeenCalledWith('navigation.menuResume', {});
  controller.dispose();
});

it('reports the game asking to hide and show the host Pause control', () => {
  const { controller, states, tell } = mount();
  expect(controller.state().hostPauseVisible).toBeUndefined();

  tell(false);
  expect(controller.state().hostPauseVisible).toBe(false);
  expect(states.at(-1)?.hostPauseVisible).toBe(false);

  tell(true);
  expect(controller.state().hostPauseVisible).toBe(true);
  expect(states.at(-1)?.hostPauseVisible).toBe(true);
});

it('stops listening when the game exits, so a late message cannot hide the control', () => {
  const { controller, states, stops, tell } = mount();
  controller.dispose();
  expect(stops.get('host.pause.visible')).toHaveBeenCalledOnce();
  const published = states.length;
  tell(false);
  expect(states).toHaveLength(published);
  expect(controller.state().hostPauseVisible).toBeUndefined();
});

it('hides the control only in play with a live bridge, never stranding a player on a failed or loading game', () => {
  expect(hidesHostPause('play', { bridgeState: 'ready', hostPauseVisible: false })).toBe(true);
  expect(hidesHostPause('play', { bridgeState: 'ready', hostPauseVisible: true })).toBe(false);
  expect(hidesHostPause('play', { bridgeState: 'ready', hostPauseVisible: false, back: { enabled: true } })).toBe(
    false,
  );
  expect(hidesHostPause('play', { bridgeState: 'ready' })).toBe(false);
  expect(hidesHostPause('play', { bridgeState: 'error', hostPauseVisible: false })).toBe(false);
  expect(hidesHostPause('play', { bridgeState: 'connecting', hostPauseVisible: false })).toBe(false);
  expect(hidesHostPause('edit', { bridgeState: 'ready', hostPauseVisible: false })).toBe(false);
});

it('relays Back availability and sends the player action to the game', () => {
  const { controller, states, stops, tellBack, frame } = mount();
  expect(controller.state().back).toBeUndefined();
  tellBack(true, 'Choose mode');
  expect(states.at(-1)?.back).toEqual({ enabled: true, label: 'Choose mode' });
  controller.back?.();
  expect(frame.send).toHaveBeenCalledWith('navigation.back', {});
  tellBack(false);
  expect(controller.state().back?.enabled).toBe(false);
  controller.dispose();
  expect(stops.get('host.back')).toHaveBeenCalledOnce();
  tellBack(true);
  expect(controller.state().back?.enabled).toBe(false);
});

it('relays a Back nobody handled only while the frame is mounted', () => {
  const { controller, requestRoot, onRootRequest } = mount();
  requestRoot();
  expect(onRootRequest).toHaveBeenCalledOnce();
  controller.dispose();
  requestRoot();
  expect(onRootRequest).toHaveBeenCalledOnce();
});
