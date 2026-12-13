import { afterEach, expect, it, vi } from 'vitest';

import { HostBridge } from './bridge.js';
import { createGameFrame, type GameFrameOptions } from './frame.js';
import { GamepadPoller, HOST_BUTTONS, type HostButton } from './gamepad.js';
import { profileById } from './input-profile.js';

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

/** A phone-sized frame whose game declares a stick and three buttons, as Dusk Helm's does. */
function phoneFrame(options: Pick<GameFrameOptions, 'inputMapping' | 'inputProfile' | 'onSystemButton'> = {}) {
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
    playerIndex: 0,
    capabilities: [],
    role: () => 'owner',
    ...options,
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

const manifest = {
  inputs: { actions: { move: 'stick', attack: 'button', use: 'button', cast: 'button', block: 'button' } },
};

it('uses the first D-pad press on a detected controller and resets the profile after disconnect', () => {
  const buttons = Array.from({ length: 17 }, (_, index) => ({
    pressed: index === 12,
    touched: index === 12,
    value: Number(index === 12),
  }));
  const deck = {
    index: 0,
    id: 'Steam Deck (STANDARD GAMEPAD Vendor: 28de Product: 11ff)',
    connected: true,
    axes: [0, 0, 0, 0],
    buttons,
  };
  let pads = [deck];
  vi.stubGlobal('navigator', { getGamepads: () => pads });
  const { frame, game } = phoneFrame();
  try {
    game('ready', { protocol: 1, manifest, marks: [] });
    const onFrame = vi.fn();
    frame.gamepads.onFrame(onFrame);
    expect(frame.inputProfile().id).toBe('generic-standard');
    frame.gamepads.poll(0);
    expect(frame.inputProfile().id).toBe('steam-deck');
    expect(onFrame).toHaveBeenLastCalledWith(
      expect.objectContaining({
        actions: expect.objectContaining({ move: { x: 0, y: -1 } }),
      }),
    );
    pads = [];
    frame.gamepads.poll(16);
    expect(frame.inputProfile().id).toBe('generic-standard');
  } finally {
    frame.dispose();
  }
});

it('uses the shipped Miyoo profile dedicated Menu as another host Pause input', () => {
  const buttons = Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 }));
  const pad = { index: 0, id: 'miyoo-fixture', connected: true, axes: [0, 0, 0, 0], buttons };
  vi.stubGlobal('navigator', { getGamepads: () => [pad] });
  const onSystemButton = vi.fn();
  const { frame } = phoneFrame({ inputProfile: profileById('miyoo-mini-flip')!, onSystemButton });
  try {
    buttons[16] = { pressed: true, touched: true, value: 1 };
    frame.gamepads.poll(16);
    frame.gamepads.poll(32);
    expect(onSystemButton).toHaveBeenCalledExactlyOnceWith('pause', { deviceIndex: 0, button: 'menu' });
  } finally {
    frame.dispose();
  }
});

it('uses a connected controller profile for text entry before the controller claims a player', () => {
  const buttons = Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 }));
  const pad = { index: 0, id: 'OGM profile trimui-smart-pro', connected: true, axes: [0, 0, 0, 0], buttons };
  vi.stubGlobal('navigator', { getGamepads: () => [pad] });
  const { frame, game } = phoneFrame();
  const { transport } = frame.bridge as unknown as { transport: { send(message: unknown): void } };
  vi.spyOn(transport, 'send').mockImplementation(() => undefined);
  try {
    expect(frame.inputProfile().id).toBe('generic-standard');
    game('host.textEntry.open', { kind: 'initials', maxLength: 3 });
    buttons[1] = { pressed: true, touched: true, value: 1 };
    frame.gamepads.poll(16);
    expect(document.querySelector('dialog[open] [role="status"]')?.textContent).toBe('Entered text: Q');
  } finally {
    frame.dispose();
  }
});

it.each([
  { layout: 'legacy', controls: undefined },
  {
    layout: 'named',
    controls: {
      gameplay: {
        layout: 'tap',
        buttons: [
          { action: 'attack', icon: 'attack', label: 'Attack', behavior: 'tap' },
          { action: 'use', icon: 'use', label: 'Use', behavior: 'tap' },
        ],
      },
    },
  },
])('honors portable pad positions with $layout controls and keeps Start for pause', ({ controls }) => {
  let held: HostButton = 'west';
  vi.stubGlobal('navigator', {
    getGamepads: () => [
      {
        index: 0,
        id: 'standard-fixture',
        connected: true,
        axes: [0, 0, 0, 0],
        buttons: HOST_BUTTONS.map((button) => ({ pressed: button === held, value: Number(button === held) })),
      },
    ],
  });
  const onSystemButton = vi.fn();
  const { frame, game } = phoneFrame({ inputMapping: { gamepad: { attack: 'north', use: 'west' } }, onSystemButton });
  const send = vi.spyOn(frame.bridge, 'send');
  try {
    game('ready', {
      protocol: 1,
      manifest: {
        inputs: { actions: { attack: 'button', use: 'button' }, ...(controls && { controls }) },
        portable: { standard: 1, targets: ['web'], pad: { attack: 'west' } },
      },
      marks: [],
    });
    frame.gamepads.poll(16);
    expect(send).toHaveBeenLastCalledWith(
      'input.frame',
      expect.objectContaining({ actions: { attack: true, use: false } }),
    );

    held = 'south';
    frame.gamepads.poll(32);
    expect(send).toHaveBeenLastCalledWith(
      'input.frame',
      expect.objectContaining({ actions: { attack: false, use: true } }),
    );

    held = 'start';
    frame.gamepads.poll(48);
    expect(onSystemButton).toHaveBeenCalledExactlyOnceWith('pause', { deviceIndex: 0, button: 'start' });
    expect(send).toHaveBeenLastCalledWith(
      'input.frame',
      expect.objectContaining({ actions: { attack: false, use: false } }),
    );
  } finally {
    frame.dispose();
  }
});

it('preserves an analog portable trigger and ignores bindings for undeclared actions', () => {
  const buttons = HOST_BUTTONS.map(() => ({ pressed: false, value: 0 }));
  buttons[HOST_BUTTONS.indexOf('l2')] = { pressed: true, value: 0.75 };
  vi.stubGlobal('navigator', {
    getGamepads: () => [{ index: 0, id: 'standard-fixture', connected: true, axes: [0, 0, 0, 0], buttons }],
  });
  const onSystemButton = vi.fn();
  const { frame, game } = phoneFrame({ onSystemButton });
  const send = vi.spyOn(frame.bridge, 'send');
  try {
    game('ready', {
      protocol: 1,
      manifest: {
        inputs: { actions: { throttle: 'axis' } },
        portable: { pad: { throttle: 'l2', missing: 'select' } },
      },
      marks: [],
    });
    frame.gamepads.poll(16);
    expect(send).toHaveBeenLastCalledWith('input.frame', expect.objectContaining({ actions: { throttle: 0.75 } }));

    buttons[HOST_BUTTONS.indexOf('select')] = { pressed: true, value: 1 };
    frame.gamepads.poll(32);
    expect(onSystemButton).toHaveBeenCalledExactlyOnceWith('back', { deviceIndex: 0, button: 'select' });
  } finally {
    frame.dispose();
  }
});

it('keeps legacy self controls from acquiring a second host overlay', () => {
  const { frame, game, layer } = phoneFrame();
  game('ready', {
    protocol: 1,
    manifest: { inputs: { actions: { move: 'stick' }, touch: 'self' } },
    marks: [],
    firstFrameSignal: true,
  });
  game('load.frame', {});
  expect(layer.hidden).toBe(true);
  vi.spyOn(frame.bridge, 'send').mockReturnValue(true);
  frame.setMode('play');
  expect(layer.hidden).toBe(true);
  frame.dispose();
});

it('keeps the controls off the loading screen until the game draws its first frame', () => {
  const { frame, game, layer } = phoneFrame();
  game('ready', { protocol: 1, manifest, marks: [], firstFrameSignal: true });
  expect(layer.querySelector('[data-stick="move"]')).not.toBeNull();
  expect(layer.hidden).toBe(true);
  game('load.frame', {});
  expect(layer.hidden).toBe(false);
  frame.dispose();
});

it('also waits for the observed first frame of a build that does not signal its own', () => {
  const { frame, game, layer } = phoneFrame();
  game('ready', { protocol: 1, manifest, marks: [] });
  expect(layer.hidden).toBe(true);
  window.dispatchEvent(
    new MessageEvent('message', {
      data: { type: 'ogm.frame.ready.v2' },
      origin: 'https://games.test',
      source: frame.iframe.contentWindow,
    }),
  );
  expect(layer.hidden).toBe(false);
  frame.dispose();
});

it('shows no controls on a title the game marks none, and every control once it plays', () => {
  const { frame, game, layer, shown } = phoneFrame();
  /* A game sets its title's layout while mounting, before it reports ready. */
  game('host.controls', { layout: 'none' });
  game('ready', { protocol: 1, manifest, marks: [], firstFrameSignal: true });
  game('load.frame', {});
  expect(layer.hidden).toBe(true);
  game('host.controls', { layout: 'gameplay' });
  for (const control of ['[data-stick="move"]', '[data-action="attack"]', '[data-action="cast"]']) {
    expect(shown(control)).toBe(true);
  }
  frame.dispose();
});

it('keeps only what a menu reads under menu: the stick, A (first button) and B (third)', () => {
  const { frame, game, shown } = phoneFrame();
  game('ready', { protocol: 1, manifest, marks: [], firstFrameSignal: true });
  game('load.frame', {});
  game('host.controls', { layout: 'menu' });
  expect(shown('[data-stick="move"]')).toBe(true);
  expect(shown('[data-action="attack"]')).toBe(true);
  expect(shown('[data-action="use"]')).toBe(false);
  expect(shown('[data-action="cast"]')).toBe(true);
  expect(shown('[data-action="block"]')).toBe(false);
  frame.dispose();
});

it('applies a menu layout the game chose before it was ready once the controls are drawn', () => {
  const { frame, game, shown } = phoneFrame();
  game('host.controls', { layout: 'menu' });
  game('ready', { protocol: 1, manifest, marks: [], firstFrameSignal: true });
  game('load.frame', {});
  expect(shown('[data-action="attack"]')).toBe(true);
  expect(shown('[data-action="use"]')).toBe(false);
  game('host.controls', { layout: 'gameplay' });
  expect(shown('[data-action="use"]')).toBe(true);
  frame.dispose();
});

it('shows the controls when the observed first frame arrived before the game was ready', () => {
  const { frame, game, layer } = phoneFrame();
  window.dispatchEvent(
    new MessageEvent('message', {
      data: { type: 'ogm.frame.ready.v2' },
      origin: 'https://games.test',
      source: frame.iframe.contentWindow,
    }),
  );
  game('ready', { protocol: 1, manifest, marks: [] });
  expect(layer.hidden).toBe(false);
  frame.dispose();
});

it('shows every control for a game that never chooses, as before', () => {
  const { frame, game, shown } = phoneFrame();
  game('ready', { protocol: 1, manifest, marks: [], firstFrameSignal: true });
  game('load.frame', {});
  for (const action of Object.keys(manifest.inputs.actions)) {
    expect(shown(action === 'move' ? '[data-stick="move"]' : `[data-action="${action}"]`)).toBe(true);
  }
  frame.dispose();
});

it('applies the player button-side setting to the active overlay', () => {
  const { frame, game, layer } = phoneFrame();
  game('ready', { protocol: 1, manifest, marks: [], firstFrameSignal: true });
  frame.setSettings({ mute: false, volume: 1, textScale: 1, reduceMotion: false, touchSide: 'left' });
  expect(layer.querySelector<HTMLElement>('[data-action="attack"]')!.style.left).toBe('24px');
  expect(layer.querySelector<HTMLElement>('[data-stick="move"]')!.style.right).toBe('24px');
  frame.dispose();
});

it('switches named control sets and releases a held action when the context changes', () => {
  const mappings = vi.spyOn(GamepadPoller.prototype, 'setMapping');
  const { frame, game, layer } = phoneFrame();
  const send = vi.spyOn(frame.bridge, 'send');
  game('ready', {
    protocol: 1,
    manifest: {
      inputs: {
        actions: { move: 'stick', attack: 'button', talk: 'button', block: 'button' },
        controls: {
          gameplay: {
            layout: 'stick',
            stick: 'move',
            buttons: [
              { action: 'attack', icon: 'attack', label: 'Attack', behavior: 'hold' },
              { action: 'block', icon: 'block', label: 'Block', behavior: 'hold' },
            ],
          },
          conversation: {
            layout: 'stick',
            stick: 'move',
            buttons: [{ action: 'talk', icon: 'use', label: 'Talk', behavior: 'tap' }],
          },
        },
      },
    },
    marks: [],
    firstFrameSignal: true,
  });
  game('load.frame', {});
  const attack = layer.querySelector<HTMLButtonElement>('[data-action="attack"]')!;
  expect(attack.getAttribute('aria-label')).toBe('Attack');
  attack.dispatchEvent(new Event('pointerdown', { bubbles: true }));
  game('host.controls', { layout: 'conversation' });
  expect(send).toHaveBeenCalledWith(
    'input.frame',
    expect.objectContaining({ cancelPending: true, actions: expect.objectContaining({ attack: false }) }),
  );
  expect(layer.querySelector('[data-action="attack"]')).toBeNull();
  expect(layer.querySelector('[data-action="talk"] [data-icon="use"]')).not.toBeNull();
  expect(mappings).toHaveBeenLastCalledWith(
    { move: 'leftStick', talk: 'south' },
    { move: 'stick', talk: 'button' },
    true,
    false,
  );
  mappings.mockRestore();
  frame.dispose();
});

it('maps a named menu confirm and back to the south and east buttons', () => {
  const mappings = vi.spyOn(GamepadPoller.prototype, 'setMapping');
  const { frame, game } = phoneFrame();
  game('ready', {
    protocol: 1,
    manifest: {
      inputs: {
        actions: { move: 'stick', confirm: 'button', back: 'button' },
        controls: {
          menu: {
            layout: 'dpad',
            stick: 'move',
            buttons: [
              { action: 'confirm', icon: 'confirm', label: 'Confirm', behavior: 'tap' },
              { action: 'back', icon: 'back', label: 'Back', behavior: 'tap' },
            ],
          },
        },
      },
    },
    marks: [],
  });
  game('host.controls', { layout: 'menu' });
  expect(mappings).toHaveBeenLastCalledWith(
    { move: 'leftStick', confirm: 'south', back: 'east' },
    { move: 'stick', confirm: 'button', back: 'button' },
    true,
    false,
  );
  mappings.mockRestore();
  frame.dispose();
});

it.each([
  ['generic-standard', 'south', 'east', 'jump', 'use'],
  ['miyoo-mini-flip', 'east', 'south', 'use', 'jump'],
])('publishes the %s default menu mapping once for an unchanged layout', (profile, confirm, back, ok, cancel) => {
  const { frame, game } = phoneFrame({
    inputProfile: profileById(profile),
    inputMapping: { gamepad: { removedAction: 'east' } },
  });
  const send = vi.spyOn(frame.bridge, 'send');
  game('ready', {
    protocol: 1,
    manifest: { inputs: { actions: { move: 'stick', jump: 'button', attack: 'button', use: 'button' } } },
    marks: [],
    hostInput: true,
  });
  game('host.controls', { layout: 'gameplay' });
  game('host.controls', { layout: 'gameplay' });
  expect(send.mock.calls.filter(([type]) => type === 'host.input')).toEqual([
    [
      'host.input',
      {
        profileId: profile,
        confirm,
        back,
        menu: { confirm: ok, back: cancel },
        bindings: { move: 'leftStick', jump: 'south', attack: 'west', use: 'east' },
      },
    ],
  ]);
  frame.dispose();
});

it('waits for a held, previously unmapped button to be released before it can confirm', () => {
  let held = true;
  vi.stubGlobal('navigator', {
    getGamepads: () => [
      {
        id: 'OGM profile miyoo-mini-flip',
        index: 0,
        connected: true,
        mapping: 'standard',
        timestamp: 0,
        axes: [0, 0, 0, 0],
        buttons: Array.from({ length: 17 }, (_, index) => {
          const pressed = held && index === 0;
          return { pressed, touched: pressed, value: Number(pressed) };
        }),
      },
    ],
  });
  const { frame, game } = phoneFrame({ inputProfile: profileById('miyoo-mini-flip') });
  const send = vi.spyOn(frame.bridge, 'send');
  game('ready', {
    protocol: 1,
    manifest: {
      inputs: {
        actions: { ok: 'button' },
        controls: {
          gameplay: {
            layout: 'tap',
            buttons: [{ action: 'ok', icon: 'confirm', label: 'Confirm', behavior: 'tap' }],
          },
        },
      },
    },
    marks: [],
    hostInput: true,
  });
  expect(send).toHaveBeenCalledWith('host.input', {
    profileId: 'miyoo-mini-flip',
    confirm: 'east',
    back: 'south',
    menu: { confirm: 'ok' },
    bindings: { ok: 'east' },
  });
  frame.gamepads.poll(16);
  send.mockClear();

  frame.setSettings({ mute: false, volume: 1, textScale: 1, reduceMotion: false, confirmButton: 'south' });
  expect(send.mock.calls.slice(1)).toEqual([
    ['input.frame', expect.objectContaining({ cancelPending: true, actions: { ok: false } })],
    [
      'host.input',
      {
        profileId: 'miyoo-mini-flip',
        confirm: 'south',
        back: 'east',
        menu: { confirm: 'ok' },
        bindings: { ok: 'south' },
      },
    ],
  ]);
  frame.gamepads.poll(32);
  expect(send).toHaveBeenLastCalledWith('input.frame', expect.objectContaining({ actions: { ok: false } }));
  held = false;
  frame.gamepads.poll(48);
  held = true;
  frame.gamepads.poll(64);
  expect(send).toHaveBeenLastCalledWith('input.frame', expect.objectContaining({ actions: { ok: true } }));
  frame.dispose();
});

it('does not send host.input to games that do not advertise support', () => {
  const { frame, game } = phoneFrame();
  const send = vi.spyOn(frame.bridge, 'send');
  try {
    game('ready', { protocol: 1, manifest, marks: [] });
    frame.setSettings({ mute: false, volume: 1, textScale: 1, reduceMotion: false, confirmButton: 'east' });
    expect(send.mock.calls.map(([type]) => type)).not.toContain('host.input');
  } finally {
    frame.dispose();
  }
});

it('does not assign the same gamepad button to confirm and another action', () => {
  let pressed = 0;
  const previous = Object.getOwnPropertyDescriptor(navigator, 'getGamepads');
  Object.defineProperty(navigator, 'getGamepads', {
    configurable: true,
    value: () => [
      {
        id: 'test-pad',
        index: 0,
        connected: true,
        mapping: 'standard',
        timestamp: 0,
        axes: [0, 0, 0, 0],
        buttons: Array.from({ length: 16 }, (_, index) => ({
          pressed: index === pressed,
          touched: index === pressed,
          value: Number(index === pressed),
        })),
      },
    ],
  });
  const mappings = vi.spyOn(GamepadPoller.prototype, 'setMapping');
  const { frame, game } = phoneFrame();
  const send = vi.spyOn(frame.bridge, 'send');
  game('ready', {
    protocol: 1,
    manifest: {
      inputs: {
        actions: { attack: 'button', interact: 'button' },
        controls: {
          gameplay: {
            layout: 'tap',
            buttons: [
              { action: 'attack', icon: 'attack', label: 'Attack', behavior: 'tap' },
              { action: 'interact', icon: 'confirm', label: 'Interact', behavior: 'tap' },
            ],
          },
        },
      },
    },
    marks: [],
  });
  expect(mappings).toHaveBeenLastCalledWith(
    { attack: 'west', interact: 'south' },
    { attack: 'button', interact: 'button' },
    false,
    false,
  );
  frame.gamepads.poll(100);
  expect(send).toHaveBeenLastCalledWith(
    'input.frame',
    expect.objectContaining({ actions: { attack: false, interact: true } }),
  );
  pressed = 2;
  frame.gamepads.poll(200);
  expect(send).toHaveBeenLastCalledWith(
    'input.frame',
    expect.objectContaining({ actions: { attack: true, interact: false } }),
  );
  mappings.mockRestore();
  frame.dispose();
  if (previous) Object.defineProperty(navigator, 'getGamepads', previous);
  else Reflect.deleteProperty(navigator, 'getGamepads');
});

it('uses a declared D-pad to send a stick action and clears it on release', () => {
  const { frame, game, layer } = phoneFrame();
  const send = vi.spyOn(frame.bridge, 'send');
  game('ready', {
    protocol: 1,
    manifest: {
      inputs: {
        actions: { move: 'stick' },
        controls: { gameplay: { layout: 'dpad', stick: 'move', buttons: [] } },
      },
    },
    marks: [],
    firstFrameSignal: true,
  });
  game('load.frame', {});
  const right = layer.querySelector<HTMLButtonElement>('[aria-label="Move right"]')!;
  expect(right).not.toBeNull();
  const pointer = (type: string) => {
    const event = new Event(type, { bubbles: true });
    Object.defineProperty(event, 'pointerId', { value: 1 });
    right.dispatchEvent(event);
  };
  pointer('pointerdown');
  expect(send).toHaveBeenLastCalledWith('input.frame', expect.objectContaining({ actions: { move: { x: 1, y: 0 } } }));
  pointer('pointerup');
  expect(send).toHaveBeenLastCalledWith('input.frame', expect.objectContaining({ actions: { move: { x: 0, y: 0 } } }));
  frame.dispose();
});

it('retargets a captured D-pad pointer when it slides to another direction', () => {
  const { frame, game, layer } = phoneFrame();
  const send = vi.spyOn(frame.bridge, 'send');
  game('ready', {
    protocol: 1,
    manifest: {
      inputs: {
        actions: { move: 'stick' },
        controls: {
          gameplay: { layout: 'dpad', stick: 'move', buttons: [] },
        },
      },
    },
    marks: [],
    firstFrameSignal: true,
  });
  game('load.frame', {});
  const right = layer.querySelector<HTMLButtonElement>('[data-direction="right"]')!;
  const down = layer.querySelector<HTMLButtonElement>('[data-direction="down"]')!;
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => down });
  for (const type of ['pointerdown', 'pointermove']) {
    const event = new Event(type, { bubbles: true });
    Object.defineProperty(event, 'pointerId', { value: 1 });
    right.dispatchEvent(event);
  }
  expect(send).toHaveBeenLastCalledWith('input.frame', expect.objectContaining({ actions: { move: { x: 0, y: 1 } } }));
  Reflect.deleteProperty(document, 'elementFromPoint');
  frame.dispose();
});

it('forgets held D-pad pointers when another input hides the overlay', () => {
  vi.useFakeTimers();
  const { frame, game, layer } = phoneFrame();
  const send = vi.spyOn(frame.bridge, 'send');
  game('ready', {
    protocol: 1,
    manifest: {
      inputs: {
        actions: { move: 'stick' },
        controls: {
          gameplay: { layout: 'dpad', stick: 'move', buttons: [] },
        },
      },
    },
    marks: [],
    firstFrameSignal: true,
  });
  game('load.frame', {});
  const press = (direction: string, pointerId: number) => {
    const event = new Event('pointerdown', { bubbles: true });
    Object.defineProperty(event, 'pointerId', { value: pointerId });
    layer.querySelector(`[data-direction="${direction}"]`)!.dispatchEvent(event);
  };
  press('right', 1);
  frame.overlay.noteKeyboardInput();
  vi.advanceTimersByTime(2001);
  press('left', 2);
  expect(send).toHaveBeenLastCalledWith('input.frame', expect.objectContaining({ actions: { move: { x: -1, y: 0 } } }));
  frame.dispose();
  vi.useRealTimers();
});

it('does not treat an inherited object property as a declared control set', () => {
  const { frame, game, layer } = phoneFrame();
  game('ready', {
    protocol: 1,
    manifest: {
      inputs: {
        actions: { attack: 'button' },
        controls: {
          gameplay: {
            layout: 'tap',
            buttons: [{ action: 'attack', icon: 'attack', label: 'Attack', behavior: 'tap' }],
          },
        },
      },
    },
    marks: [],
    firstFrameSignal: true,
  });
  game('load.frame', {});
  expect(() => game('host.controls', { layout: 'constructor' })).not.toThrow();
  expect(layer.querySelector('[data-action]')).toBeNull();
  frame.dispose();
});

/* #1590: the floating aim stick's tap action has no on-screen button, but a pad player must still be able to attack. */
it('binds a floating aim stick and its tap action on a gamepad', () => {
  const mappings = vi.spyOn(GamepadPoller.prototype, 'setMapping');
  const { frame, game } = phoneFrame();
  game('ready', {
    protocol: 1,
    manifest: {
      inputs: {
        actions: { move: 'stick', aim: 'stick', attack: 'button' },
        controls: {
          gameplay: {
            layout: 'two-stick',
            stick: 'move',
            secondStick: 'aim',
            secondStickMode: 'floating',
            secondStickTap: 'attack',
            buttons: [],
          },
        },
      },
    },
    marks: [],
  });
  expect(mappings).toHaveBeenLastCalledWith(
    { move: 'leftStick', aim: 'rightStick', attack: 'south' },
    { move: 'stick', aim: 'stick', attack: 'button' },
    false,
    false,
  );
  mappings.mockRestore();
  frame.dispose();
});

it('shows the counts the game sends with its controls, greying a button at 0 (#2395)', () => {
  const { frame, game, layer } = phoneFrame();
  game('ready', { protocol: 1, manifest, marks: [], firstFrameSignal: true });
  game('load.frame', {});
  game('host.controls', { layout: 'gameplay', badges: { use: 2, cast: 0 } });
  const badge = (action: string) => layer.querySelector(`[data-action="${action}"] [data-badge]`)?.textContent;
  expect([badge('use'), badge('cast'), badge('attack')]).toEqual(['2', '0', undefined]);
  expect(layer.querySelector<HTMLElement>('[data-action="cast"]')!.getAttribute('aria-disabled')).toBe('true');
  game('host.controls', { layout: 'gameplay' });
  expect(badge('cast')).toBeUndefined();
  frame.dispose();
});

it('keeps controls sent during mount and updates availability independently of counts', () => {
  const { frame, game, layer } = phoneFrame();
  const ready = { protocol: 1, manifest, marks: [], firstFrameSignal: true };
  const controls = { layout: 'gameplay', badges: { use: 2, cast: 0 } };
  const button = (action: string) => layer.querySelector<HTMLElement>(`[data-action="${action}"]`)!;
  game('host.controls', { ...controls, disabled: { use: true } });
  game('ready', ready);
  game('load.frame', {});
  expect(button('use').getAttribute('aria-disabled')).toBe('true');
  expect(button('use').querySelector('[data-badge]')?.textContent).toBe('2');
  game('host.controls', { ...controls, disabled: { cast: false } });
  expect(button('use').hasAttribute('aria-disabled')).toBe(false);
  expect(button('use').querySelector('[data-badge]')?.textContent).toBe('2');
  expect(button('cast').getAttribute('aria-disabled')).toBe('true');
  game('host.controls', { layout: 'gameplay', disabled: { use: true } });
  expect(button('use').getAttribute('aria-disabled')).toBe('true');
  expect(button('use').querySelector('[data-badge]')).toBeNull();
  game('host.controls', { ...controls, disabled: { use: true } });
  frame.dispose();

  /* The shell replaces the frame on reload. */
  const replacement = phoneFrame();
  replacement.game('ready', ready);
  const reloadedButton = replacement.layer.querySelector('[data-action="use"]')!;
  expect(reloadedButton.hasAttribute('aria-disabled')).toBe(false);
  expect(reloadedButton.querySelector('[data-badge]')).toBeNull();
  replacement.frame.dispose();
});
