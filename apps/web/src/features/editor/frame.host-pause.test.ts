import { afterEach, expect, it, vi } from 'vitest';

import type { GameFrameOptions } from '@gm/host';
import type { DesignDoc, GameManifest } from '@ogm/contracts/browser';

import { startGamepadPoller } from '../../lib/input/gamepad';
import { hidesHostPause, mountGameFrame, type GameFrameState, type MountGameFrameOptions } from './frame';

const systemStart = { deviceIndex: 0, button: 'start' } as const;
const systemBack = { deviceIndex: 0, button: 'select' } as const;

afterEach(() => document.body.replaceChildren());

function mount(
  onPauseRequest: (() => void) | null = vi.fn(),
  onRootRequest = vi.fn(),
  container = document.createElement('div'),
  menu: Pick<
    MountGameFrameOptions,
    'isHostMenuOpen' | 'canHandleGamepadStart' | 'hostBack' | 'allowGamepadBack' | 'restart'
  > = {},
  { manualAutoSave }: { manualAutoSave?: boolean } = {},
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
    dispose: vi.fn(),
  };
  const states: GameFrameState[] = [];
  let options: GameFrameOptions | undefined;
  const controller = mountGameFrame({
    container,
    gamesOrigin: 'http://127.0.0.1:10001',
    gameId: 'game',
    buildId: 'build',
    mode: 'play',
    hostBack: true,
    onRootRequest,
    design: { rev: 0, doc: {} as DesignDoc },
    create: (value) => {
      options = value;
      return frame;
    },
    onState: (state) => states.push(state),
    ...(onPauseRequest ? { onPauseRequest } : {}),
    ...menu,
  });
  expect(options?.capabilities.includes('host.back')).toBe(menu.hostBack !== false);
  expect(options?.capabilities.includes('host.pause')).toBe(onPauseRequest !== null);
  expect(options?.capabilities.includes('host.menuResume')).toBe(onPauseRequest !== null);
  expect(options?.capabilities.includes('host.restart')).toBe(menu.restart === true);
  options?.onReady?.(
    { id: 'blobs', title: 'Blobs', inputs: { actions: {} } } as GameManifest,
    [],
    false,
    manualAutoSave,
  );
  const tell = (visible: boolean) => listeners.get('host.pause.visible')?.({ visible } as never);
  const tellBack = (enabled: boolean, label?: string) => listeners.get('host.back')?.({ enabled, label } as never);
  const requestPause = () => listeners.get('host.pause')?.({} as never);
  const requestRoot = () => listeners.get('host.root')?.({} as never);
  return {
    controller,
    listeners,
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

it('publishes manual Auto save support and relays controller pause on the same frame', () => {
  const { controller, onPauseRequest, options } = mount(vi.fn(), vi.fn(), undefined, {}, { manualAutoSave: true });
  expect(controller.state().manualAutoSave).toBe(true);
  options!.onSystemButton!('pause', systemStart);
  expect(onPauseRequest).toHaveBeenCalledOnce();
  controller.dispose();
  options!.onSystemButton!('pause', systemStart);
  expect(onPauseRequest).toHaveBeenCalledOnce();
});

it.each(['failure', 'disposal', 'editor preview'])('gives Start back to the app in edit mode and on %s', (end) => {
  let canHandleGamepadStart = true;
  const { controller, onPauseRequest, options } = mount(vi.fn(), vi.fn(), undefined, {
    canHandleGamepadStart: () => canHandleGamepadStart,
  });
  const buttons = Array.from({ length: 10 }, () => ({ pressed: false, value: 0 }));
  vi.stubGlobal('navigator', { getGamepads: () => [{ index: 0, axes: [0, 0, 0, 0], buttons }] });
  const requestFrame = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1);
  const dismiss = vi.fn((event: KeyboardEvent) => {
    if (event.code === 'Escape') event.preventDefault();
  });
  const focused = document.createElement('button');
  document.body.append(focused);
  focused.focus();
  focused.addEventListener('keydown', dismiss);
  const stop = startGamepadPoller();
  const pollStart = (pressed: boolean, at: number) => {
    buttons[9] = { pressed, value: Number(pressed) };
    requestFrame.mock.lastCall![0](at);
  };

  try {
    pollStart(true, 0);
    expect(dismiss).not.toHaveBeenCalled();
    options!.onSystemButton!('pause', systemStart);
    expect(dismiss).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ key: 'Escape', code: 'Escape' }));
    expect(onPauseRequest).not.toHaveBeenCalled();

    controller.setMode('edit');
    pollStart(true, 16);
    expect(dismiss).toHaveBeenCalledOnce();
    pollStart(false, 32);
    pollStart(true, 48);
    expect(dismiss).toHaveBeenCalledTimes(2);

    controller.setMode('play');
    pollStart(false, 64);
    pollStart(true, 80);
    expect(dismiss).toHaveBeenCalledTimes(2);

    if (end === 'failure') options!.onError!({ code: 'ready-timeout', message: 'The frame stopped.' });
    else if (end === 'disposal') controller.dispose();
    else canHandleGamepadStart = false;
    pollStart(true, 96);
    expect(dismiss).toHaveBeenCalledTimes(2);
    pollStart(false, 112);
    pollStart(true, 128);
    expect(dismiss).toHaveBeenCalledTimes(3);
    options!.onSystemButton!('pause', systemStart);
    expect(dismiss).toHaveBeenCalledTimes(3);
  } finally {
    stop();
    controller.dispose();
    requestFrame.mockRestore();
    vi.unstubAllGlobals();
  }
});

it('does not open pause again if the app already handled the same Start press as Escape', () => {
  let canHandleGamepadStart = false;
  const { controller, onPauseRequest, options } = mount(vi.fn(), vi.fn(), undefined, {
    canHandleGamepadStart: () => canHandleGamepadStart,
  });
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
    canHandleGamepadStart = true;
    options!.onSystemButton!('pause', systemStart);
    expect(onPauseRequest).not.toHaveBeenCalled();

    buttons[9] = { pressed: false, value: 0 };
    callbacks.shift()!(16);
    buttons[9] = { pressed: true, value: 1 };
    callbacks.shift()!(32);
    options!.onSystemButton!('pause', systemStart);
    expect(onPauseRequest).toHaveBeenCalledOnce();
  } finally {
    stop();
    vi.unstubAllGlobals();
    controller.dispose();
  }
});

it('sends a controller system Back only while both the game and embedding surface allow it', () => {
  let menuOpen = false;
  const { controller, frame, options, tellBack } = mount(vi.fn(), vi.fn(), undefined, {
    allowGamepadBack: () => !menuOpen,
  });
  const pressBack = () => options!.onSystemButton!('back', systemBack);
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

it('keeps controller Back out of frames that do not offer host Back', () => {
  const { controller, frame, options, tellBack } = mount(null, vi.fn(), undefined, { hostBack: false });
  try {
    tellBack(true);
    options!.onSystemButton!('back', systemBack);
    expect(frame.send).not.toHaveBeenCalledWith('navigation.back', {});
  } finally {
    controller.dispose();
  }
});

it('gives Start to the app when a nested route makes the game frame inert', () => {
  const underlay = document.createElement('div');
  const container = document.createElement('div');
  underlay.append(container);
  document.body.append(underlay);
  const pause = vi.fn();
  const { controller, options } = mount(pause, vi.fn(), container);
  const buttons = Array.from({ length: 10 }, () => ({ pressed: false, value: 0 }));
  vi.stubGlobal('navigator', { getGamepads: () => [{ index: 0, axes: [], buttons }] });
  const requestFrame = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1);
  const appKeydown = vi.fn();
  document.body.addEventListener('keydown', appKeydown);
  const stop = startGamepadPoller();
  try {
    underlay.setAttribute('inert', '');
    buttons[9] = { pressed: true, value: 1 };
    requestFrame.mock.lastCall![0](0);
    expect(appKeydown).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ key: 'Escape' }));
    options!.onSystemButton!('pause', systemStart);
    expect(appKeydown).toHaveBeenCalledOnce();
    expect(pause).not.toHaveBeenCalled();
  } finally {
    stop();
    controller.dispose();
    document.body.removeEventListener('keydown', appKeydown);
    requestFrame.mockRestore();
    vi.unstubAllGlobals();
  }
});

it('keeps controller Back out of the game while its host HUD is open', () => {
  const { controller, frame, options, tellBack } = mount();
  const hud = document.createElement('div');
  hud.setAttribute('data-gamepad-escape-target', '');
  hud.innerHTML = '<div role="dialog"></div>';
  document.body.append(hud);
  try {
    tellBack(true);
    options!.onSystemButton!('back', systemBack);
    expect(frame.send).not.toHaveBeenCalledWith('navigation.back', {});
    hud.remove();
    options!.onSystemButton!('back', systemBack);
    expect(frame.send).toHaveBeenCalledWith('navigation.back', {});
  } finally {
    controller.dispose();
  }
});

it('keeps simultaneous Start and Back out of the game before the pause dialog renders', () => {
  let hostMenuOpen = false;
  const { controller, frame, options, tellBack } = mount(
    () => {
      hostMenuOpen = true;
    },
    vi.fn(),
    undefined,
    { isHostMenuOpen: () => hostMenuOpen },
  );
  try {
    tellBack(true);
    options!.onSystemButton!('pause', systemStart);
    options!.onSystemButton!('back', systemBack);
    expect(frame.send).not.toHaveBeenCalledWith('navigation.back', {});
    hostMenuOpen = false;
    options!.onSystemButton!('back', systemBack);
    expect(frame.send).toHaveBeenCalledWith('navigation.back', {});
  } finally {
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

it('knows whether the game is in play from its latest word, and nothing before it', () => {
  const { controller, listeners } = mount();
  expect(controller.state().inPlay).toBeUndefined();
  listeners.get('host.inPlay')?.({ inPlay: false } as never);
  expect(controller.state().inPlay).toBe(false);
  listeners.get('host.inPlay')?.({ inPlay: true } as never);
  expect(controller.state().inPlay).toBe(true);
  controller.dispose();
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

it('tells the game when the player restarted it', () => {
  // The mount helper compares the capabilities with these options, here and, without a restart, in every other test.
  const { controller } = mount(undefined, undefined, undefined, { restart: true });
  expect(controller.state().bridgeState).toBe('ready');
});
