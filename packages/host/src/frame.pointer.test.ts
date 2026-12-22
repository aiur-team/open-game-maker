import { afterEach, expect, it, vi } from 'vitest';

import { HOST_BUTTONS } from '@ogm/contracts/input';

import { HostBridge } from './bridge.js';
import { createGameFrame, type GameFrameOptions } from './frame.js';

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

/** A phone-sized frame whose game declares a stick and three buttons, as Dusk Helm's does. */
function phoneFrame(
  onPointerPauseRequest?: () => void,
  onSystemButton?: () => void,
  playerIndex = 0,
  inputMapping?: GameFrameOptions['inputMapping'],
) {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(pointer: coarse)' }));
  const container = document.createElement('div');
  document.body.append(container);
  const on = vi.spyOn(HostBridge.prototype, 'on');
  const frame = createGameFrame({
    container,
    gamesOrigin: 'https://games.test',
    appOrigin: 'https://app.test',
    gameId: 'g',
    buildId: 'b',
    build: 'published',
    mode: 'play',
    playerIndex,
    inputMapping,
    capabilities: [],
    role: () => 'owner',
    onPointerPauseRequest,
    onSystemButton,
  });
  const ready = on.mock.calls.find(([type]) => type === 'ready')?.[1] as (payload: unknown) => void;
  on.mockRestore();
  const receive = (frame.bridge as unknown as { receive(message: unknown): void }).receive.bind(frame.bridge);
  let id = 0;
  /* `ready` goes straight to the host's handler: this manifest carries only the inputs under test. */
  const game = (t: string, payload: unknown) =>
    t === 'ready' ? ready(payload) : receive({ v: 1, id: `game-${++id}`, t, payload });
  const layer = frame.iframe.nextElementSibling as HTMLElement;
  const shown = (selector: string) => {
    const control = layer.querySelector<HTMLElement>(selector);
    return !layer.hidden && control !== null && control.style.visibility !== 'hidden';
  };
  return { frame, game, layer, shown };
}

const pointerManifest = {
  inputs: {
    actions: { cursor: 'stick', click: 'button', context: 'button', grab: 'button', zoom: 'axis' },
    controls: {
      gameplay: {
        layout: 'tap',
        kind: 'pointer',
        pointer: { position: 'cursor', primary: 'click', secondary: 'context', drag: 'grab', zoom: 'zoom' },
        buttons: [],
      },
    },
  },
};

it('requests one host pause from Escape in the pointer controls', () => {
  const pause = vi.fn();
  const { frame, game, layer } = phoneFrame(pause);
  try {
    game('ready', { manifest: pointerManifest, marks: [], firstFrameSignal: true });
    game('load.frame', {});
    const surface = layer.querySelector<HTMLElement>('[aria-label="Game pointer"]')!;
    expect(frame.overlay.focusPointer()).toBe(true);
    expect(document.activeElement).toBe(surface);
    const key = (repeat: boolean) =>
      new KeyboardEvent('keydown', { code: 'Escape', bubbles: true, cancelable: true, repeat });
    const event = key(false);
    surface.dispatchEvent(event);
    surface.dispatchEvent(key(true));
    expect(event.defaultPrevented).toBe(true);
    expect(pause).toHaveBeenCalledTimes(1);
  } finally {
    frame.dispose();
  }
});

it('cancels a captured mouse press once when focus leaves the pointer surface', () => {
  const { frame, game, layer } = phoneFrame();
  try {
    const send = vi.spyOn(frame.bridge, 'send');
    game('ready', { manifest: pointerManifest, marks: [], firstFrameSignal: true });
    game('load.frame', {});
    const surface = layer.querySelector<HTMLElement>('[aria-label="Game pointer"]')!;
    const outside = document.createElement('button');
    document.body.append(outside);
    surface.dispatchEvent(
      new PointerEvent('pointerdown', { pointerId: 1, pointerType: 'mouse', button: 0, buttons: 1 }),
    );
    expect(document.activeElement).toBe(surface);
    expect(send).toHaveBeenLastCalledWith(
      'input.frame',
      expect.objectContaining({ actions: expect.objectContaining({ click: true }) }),
    );
    outside.focus();
    const cancels = () =>
      send.mock.calls.filter(([type, payload]) => type === 'input.frame' && 'cancelPending' in (payload as object));
    expect(cancels()).toEqual([
      [
        'input.frame',
        expect.objectContaining({ cancelPending: true, actions: expect.objectContaining({ click: false }) }),
      ],
    ]);
    window.dispatchEvent(new Event('blur'));
    expect(cancels()).toHaveLength(1);
  } finally {
    frame.dispose();
  }
});

it('routes Start once through the existing system-button owner when both callbacks are present', () => {
  let pressed = false;
  const pad = {
    id: 'standard pad',
    index: 0,
    connected: true,
    mapping: 'standard',
    timestamp: 0,
    axes: [0, 0, 0, 0],
    get buttons() {
      return HOST_BUTTONS.map((name) => ({
        pressed: name === 'start' && pressed,
        value: Number(name === 'start' && pressed),
      }));
    },
  };
  vi.stubGlobal('navigator', { getGamepads: () => [pad] });
  const pause = vi.fn();
  const system = vi.fn();
  const { frame, game } = phoneFrame(pause, system);
  try {
    game('ready', { manifest: pointerManifest, marks: [], firstFrameSignal: true });
    game('load.frame', {});
    pressed = true;
    frame.gamepads.poll(100);
    frame.gamepads.poll(200);
    expect(system).toHaveBeenCalledOnce();
    expect(pause).not.toHaveBeenCalled();
  } finally {
    frame.dispose();
  }
});

it('routes the first physical pad to a nonzero local pointer seat', () => {
  let held = '';
  const pad = {
    id: 'standard pad',
    index: 0,
    connected: true,
    mapping: 'standard',
    timestamp: 0,
    axes: [0, 0, 0, 0],
    get buttons() {
      return HOST_BUTTONS.map((name) => ({ pressed: name === held, value: Number(name === held) }));
    },
  };
  vi.stubGlobal('navigator', { getGamepads: () => [pad] });
  const pause = vi.fn();
  const { frame, game } = phoneFrame(pause, undefined, 1);
  try {
    const send = vi.spyOn(frame.bridge, 'send');
    game('ready', { manifest: pointerManifest, marks: [], firstFrameSignal: true });
    game('load.frame', {});
    held = 'south';
    frame.gamepads.poll(100);
    expect(send).toHaveBeenCalledWith(
      'input.frame',
      expect.objectContaining({ playerIndex: 1, actions: expect.objectContaining({ click: true }) }),
    );
    held = '';
    frame.gamepads.poll(200);
    held = 'start';
    frame.gamepads.poll(300);
    expect(pause).toHaveBeenCalledOnce();
  } finally {
    frame.dispose();
  }
});

it('hands the pointer to a remaining claimed pad after the first disconnects', () => {
  const held = ['south', 'west'];
  const pad = (index: number) => ({
    id: `pad-${index}`,
    index,
    connected: true,
    mapping: 'standard',
    timestamp: 0,
    axes: [0, 0, 0, 0],
    get buttons() {
      return HOST_BUTTONS.map((name) => ({ pressed: name === held[index], value: Number(name === held[index]) }));
    },
  });
  let pads = [pad(0), pad(1)];
  vi.stubGlobal('navigator', { getGamepads: () => pads });
  const pause = vi.fn();
  const { frame, game } = phoneFrame(pause, undefined, 1);
  try {
    const send = vi.spyOn(frame.bridge, 'send');
    game('ready', { manifest: pointerManifest, marks: [], firstFrameSignal: true });
    game('load.frame', {});
    frame.gamepads.poll(100);
    pads = [pads[1]!];
    frame.gamepads.poll(200);
    expect(send).toHaveBeenLastCalledWith(
      'input.frame',
      expect.objectContaining({ playerIndex: 1, actions: expect.objectContaining({ context: true }) }),
    );
    held[1] = '';
    frame.gamepads.poll(300);
    held[1] = 'start';
    frame.gamepads.poll(400);
    expect(pause).toHaveBeenCalledOnce();
  } finally {
    frame.dispose();
  }
});

it('preserves a mapped Start action in non-pointer games with a pointer pause callback', () => {
  const pad = {
    id: 'standard pad',
    index: 0,
    connected: true,
    mapping: 'standard',
    timestamp: 0,
    axes: [0, 0, 0, 0],
    buttons: HOST_BUTTONS.map((name) => ({ pressed: name === 'start', value: Number(name === 'start') })),
  };
  vi.stubGlobal('navigator', { getGamepads: () => [pad] });
  const pause = vi.fn();
  const { frame, game } = phoneFrame(pause, undefined, 0, { gamepad: { gameStart: 'start' } });
  try {
    const send = vi.spyOn(frame.bridge, 'send');
    game('ready', { manifest: { inputs: { actions: { gameStart: 'button' } } }, marks: [], firstFrameSignal: true });
    game('load.frame', {});
    frame.gamepads.poll(100);
    expect(send).toHaveBeenCalledWith('input.frame', expect.objectContaining({ actions: { gameStart: true } }));
    expect(pause).not.toHaveBeenCalled();
  } finally {
    frame.dispose();
  }
});

it('uses the claimed pad Start edge to pause only during visible pointer play', () => {
  let pressed = false;
  const pad = {
    id: 'standard pad',
    index: 3,
    connected: true,
    mapping: 'standard',
    timestamp: 0,
    axes: [0, 0, 0, 0],
    get buttons() {
      return HOST_BUTTONS.map((name) => {
        const held = name === 'start' && pressed;
        return { pressed: held, touched: held, value: Number(held) };
      });
    },
  };
  const previous = Object.getOwnPropertyDescriptor(navigator, 'getGamepads');
  Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [null, null, null, pad] });
  const pause = vi.fn();
  const { frame, game } = phoneFrame(pause);
  try {
    const send = vi.spyOn(frame.bridge, 'send');
    game('ready', { manifest: pointerManifest, marks: [], firstFrameSignal: true });
    pressed = true;
    frame.gamepads.poll(100);
    game('load.frame', {});
    frame.gamepads.poll(200);
    expect(pause).not.toHaveBeenCalled();

    pressed = false;
    frame.gamepads.poll(300);
    pressed = true;
    frame.gamepads.poll(400);
    frame.gamepads.poll(500);
    expect(pause).toHaveBeenCalledTimes(1);
    expect(
      send.mock.calls.some(([type, payload]) => type === 'input.frame' && JSON.stringify(payload).includes('"start"')),
    ).toBe(false);

    frame.send('lifecycle.pause', {});
    pressed = false;
    frame.gamepads.poll(600);
    pressed = true;
    frame.gamepads.poll(700);
    frame.send('lifecycle.resume', {});
    frame.gamepads.poll(800);
    expect(pause).toHaveBeenCalledTimes(1);
  } finally {
    frame.dispose();
    if (previous) Object.defineProperty(navigator, 'getGamepads', previous);
    else Reflect.deleteProperty(navigator, 'getGamepads');
  }
});
