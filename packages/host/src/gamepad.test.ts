import duskHelm from '@ogm/contracts/fixtures/live-builds/manifests/dusk-helm.json' with { type: 'json' };
import goblinCellar from '@ogm/contracts/fixtures/live-builds/manifests/goblin-cellar.json' with { type: 'json' };
import { gameManifestSchema } from '@ogm/contracts/game';
import { describe, expect, it, vi } from 'vitest';

import { HOST_BUTTONS, GamepadPoller, defaultGamepadMapping } from './index.js';

function pad(index: number, buttons: number[], axes = [0, 0, 0, 0]): Gamepad {
  return {
    id: `pad-${index}`,
    index,
    connected: true,
    mapping: 'standard',
    timestamp: 0,
    axes,
    buttons: Array.from({ length: 17 }, (_, button) => ({
      pressed: (buttons[button] ?? 0) > 0,
      touched: (buttons[button] ?? 0) > 0,
      value: buttons[button] ?? 0,
    })),
    vibrationActuator: null,
  } as unknown as Gamepad;
}

function padWithDpad(up: number, down = 0, left = 0): Gamepad {
  const buttons = Array<number>(15).fill(0);
  buttons[12] = up;
  buttons[13] = down;
  buttons[14] = left;
  return pad(0, buttons);
}

describe('GamepadPoller', () => {
  it.each([
    { binding: 'up', index: 12 },
    { binding: 'menu', index: 16 },
  ] as const)('reads $binding at standard button index $index', ({ binding, index }) => {
    expect(HOST_BUTTONS.indexOf(binding)).toBe(index);
    const buttons = Array<number>(17).fill(0);
    buttons[index] = 1;
    const frames = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => [pad(0, buttons)] });
    poller.setMapping({ activate: binding }, { activate: 'button' });
    poller.onFrame(frames);

    poller.poll();

    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { activate: true } }));
  });

  it('assigns defaults in declaration order and leaves the tenth button unbound', () => {
    const mapping = defaultGamepadMapping({
      move: 'stick',
      jump: 'button',
      attack: 'button',
      aim: 'stick',
      use: 'button',
      roll: 'button',
      block: 'button',
      run: 'button',
      potion: 'button',
      inventory: 'button',
      map: 'button',
      emote: 'button',
    });

    expect(mapping).toEqual({
      move: 'leftStick',
      jump: 'south',
      attack: 'west',
      aim: 'rightStick',
      use: 'east',
      roll: 'north',
      block: 'l1',
      run: 'r1',
      potion: 'l2',
      inventory: 'r2',
      map: 'select',
    });
    expect(mapping).not.toHaveProperty('emote');
  });

  it.each([
    ['dusk-helm', duskHelm, 'map'],
    ['goblin-cellar', goblinCellar, 'potion'],
  ] as const)('assigns seven distinct button positions for %s', (_game, manifest, seventhAction) => {
    const { inputs } = gameManifestSchema.parse(manifest);
    const mapping = defaultGamepadMapping(inputs.actions);
    const buttons = Object.entries(mapping)
      .filter(([action]) => inputs.actions[action] === 'button')
      .map(([, position]) => position);

    expect(new Set(buttons).size).toBe(7);
    expect(mapping[seventhAction]).toBe('l2');
  });

  it('reserves an explicit Select binding when filling defaults', () => {
    const buttons = Array<number>(17).fill(0);
    buttons[HOST_BUTTONS.indexOf('select')] = 1;
    const frames = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => [pad(0, buttons)] });
    poller.setMapping(
      { map: 'select' },
      {
        map: 'button',
        jump: 'button',
        attack: 'button',
        use: 'button',
        roll: 'button',
        block: 'button',
        run: 'button',
        potion: 'button',
        inventory: 'button',
      },
    );
    poller.onFrame(frames);
    poller.poll(0);
    expect(frames).toHaveBeenLastCalledWith(
      expect.objectContaining({
        actions: {
          map: true,
          jump: false,
          attack: false,
          use: false,
          roll: false,
          block: false,
          run: false,
          potion: false,
          inventory: false,
        },
      }),
    );
  });

  it('keeps system Back and D-pad movement when only undeclared rig actions use those bindings', () => {
    const buttons = Array<number>(17).fill(0);
    buttons[HOST_BUTTONS.indexOf('select')] = 1;
    buttons[HOST_BUTTONS.indexOf('up')] = 1;
    const onSystemButton = vi.fn();
    const frames = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => [pad(0, buttons)], onSystemButton });
    poller.setMapping({ missingBack: 'select', missingMove: 'dpad' }, { move: 'stick' });
    poller.onFrame(frames);
    poller.poll(0);
    expect(onSystemButton).toHaveBeenCalledExactlyOnceWith('back', 0);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { move: { x: 0, y: -1 } } }));
  });

  it.each(['during', 'after'] as const)(
    'requires a fresh Select press when switching to a game action %s host Back',
    (when) => {
      const buttons = Array<number>(17).fill(0);
      const select = HOST_BUTTONS.indexOf('select');
      buttons[select] = 1;
      const onSystemButton = vi.fn(() => {
        if (when === 'during') bindSelect();
      });
      const frames = vi.fn();
      const poller = new GamepadPoller({ getGamepads: () => [pad(0, buttons)], onSystemButton });
      const bindSelect = () => poller.setMapping({ map: 'select' }, { map: 'button' }, true);
      poller.setMapping(undefined, { jump: 'button' });
      poller.onFrame(frames);
      poller.poll(0);
      expect(onSystemButton).toHaveBeenCalledExactlyOnceWith('back', 0);

      if (when === 'after') bindSelect();
      poller.poll(16);
      expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { map: false } }));

      buttons[select] = 0;
      poller.poll(32);
      buttons[select] = 1;
      poller.poll(48);
      expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { map: true } }));
      expect(onSystemButton).toHaveBeenCalledOnce();
    },
  );

  it('chooses the stronger direction and normalizes the D-pad diagonal', () => {
    const buttons = Array<number>(16).fill(0);
    let axes = [0, 0, 0, 0];
    const frames = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => [pad(0, buttons, axes)] });
    poller.setMapping({ move: 'leftStick' }, { move: 'stick' });
    poller.onFrame(frames);

    buttons[12] = 1;
    poller.poll(0);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { move: { x: 0, y: -1 } } }));
    buttons[15] = 1;
    axes = [0.9, 0, 0, 0];
    poller.poll(16);
    expect(frames).toHaveBeenLastCalledWith(
      expect.objectContaining({
        actions: { move: { x: Math.SQRT1_2, y: -Math.SQRT1_2 } },
      }),
    );
    axes = [0.8, 0.8, 0, 0];
    poller.poll(32);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { move: { x: 0.8, y: 0.8 } } }));
  });

  it.each(['leftStick', 'dpad'] as const)('keeps a directly bound D-pad direction out of %s movement', (move) => {
    let current = padWithDpad(1);
    const frames = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => [current] });
    poller.setMapping({ move, jump: 'up' }, { move: 'stick', jump: 'button' });
    poller.onFrame(frames);

    poller.poll(0);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { move: { x: 0, y: 0 }, jump: true } }));

    current = padWithDpad(1, 0, 1);
    poller.poll(16);
    expect(frames).toHaveBeenLastCalledWith(
      expect.objectContaining({ actions: { move: { x: -1, y: 0 }, jump: true } }),
    );
  });

  it('reads D-pad and face-diamond actions independently of the physical left stick', () => {
    const buttons = Array<number>(16).fill(0);
    buttons[1] = 1;
    buttons[3] = 1;
    buttons[12] = 1;
    const frames = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => [pad(0, buttons)] });
    poller.setMapping(
      { move: 'leftStick', aim: 'faceDiamond', navigate: 'dpad' },
      {
        move: 'stick',
        aim: 'stick',
        navigate: 'stick',
      },
    );
    poller.onFrame(frames);
    poller.poll(0);
    expect(frames).toHaveBeenLastCalledWith(
      expect.objectContaining({
        actions: { move: { x: 0, y: 0 }, aim: { x: Math.SQRT1_2, y: -Math.SQRT1_2 }, navigate: { x: 0, y: -1 } },
      }),
    );
  });

  it.each([
    { oldBinding: 'leftStick', newBinding: 'up', index: 12 },
    { oldBinding: 'faceDiamond', newBinding: 'east', index: 1 },
  ] as const)('requires a fresh $newBinding press when leaving $oldBinding', ({ oldBinding, newBinding, index }) => {
    const buttons = Array<number>(16).fill(0);
    buttons[index] = 1;
    const frames = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => [pad(0, buttons)] });
    poller.setMapping({ move: oldBinding }, { move: 'stick' });
    poller.onFrame(frames);
    poller.poll(0);
    poller.setMapping({ choose: newBinding }, { choose: 'button' }, true);
    poller.poll(16);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { choose: false } }));
    buttons[index] = 0;
    poller.poll(32);
    buttons[index] = 1;
    poller.poll(48);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { choose: true } }));
  });

  it('claims pads in order and maps declared actions', () => {
    let pads: (Gamepad | null)[] = [pad(3, [1])];
    const frames = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => pads, now: () => 10 });
    poller.setMapping({ move: 'leftStick', jump: 'south' }, { move: 'stick', jump: 'button' });
    poller.onFrame(frames);

    poller.poll();
    expect(frames).toHaveBeenLastCalledWith(
      expect.objectContaining({ playerIndex: 0, source: 'gamepad', actions: { move: { x: 0, y: 0 }, jump: true } }),
    );

    pads = [pad(3, [1]), pad(7, [0, 1])];
    poller.poll(20);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ playerIndex: 1 }));
  });

  it('reports the claimed player, device index and ID only when the claimed set changes', () => {
    let pads: (Gamepad | null)[] = [pad(2, [])];
    const onConnection = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => pads, onConnection });
    poller.poll(0);
    expect(onConnection).not.toHaveBeenCalled();
    pads = [pad(2, [1])];
    poller.poll(10);
    poller.poll(20);
    expect(onConnection).toHaveBeenCalledExactlyOnceWith([{ deviceIndex: 2, playerIndex: 0, id: 'pad-2' }]);
    pads = [];
    poller.poll(30);
    expect(onConnection).toHaveBeenLastCalledWith([]);
  });

  it('reports independent Start and Select edges from the same sample', () => {
    const buttons = Array<number>(17).fill(0);
    buttons[8] = 1;
    buttons[9] = 1;
    const onSystemButton = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => [pad(0, buttons)], onSystemButton });
    poller.poll(0);
    poller.poll(16);
    expect(onSystemButton.mock.calls).toEqual([
      ['pause', 0],
      ['back', 0],
    ]);
  });

  it('sends one pause edge and preserves an explicitly bound Select action', () => {
    const onSystemButton = vi.fn();
    const frames = vi.fn();
    let buttons = Array<number>(17).fill(0);
    const poller = new GamepadPoller({ getGamepads: () => [pad(0, buttons)], onSystemButton });
    poller.setSystemButtons({ pause: ['start', 'menu'], back: 'select' });
    poller.setMapping({ map: 'select' }, { map: 'button' });
    poller.onFrame(frames);

    buttons[9] = 1;
    poller.poll(0);
    poller.poll(10);
    expect(onSystemButton).toHaveBeenCalledExactlyOnceWith('pause', 0);
    buttons = Array<number>(17).fill(0);
    buttons[8] = 1;
    buttons[16] = 1;
    poller.poll(20);
    expect(onSystemButton).toHaveBeenCalledTimes(2);
    expect(onSystemButton).toHaveBeenLastCalledWith('pause', 0);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { map: true } }));
  });

  it('routes unbound Select to Back and does not replay a Start held in edit mode', () => {
    const onSystemButton = vi.fn();
    const buttons = Array<number>(17).fill(0);
    const poller = new GamepadPoller({ getGamepads: () => [pad(0, buttons)], onSystemButton });
    buttons[8] = 1;
    poller.poll(0);
    expect(onSystemButton).toHaveBeenCalledExactlyOnceWith('back', 0);

    poller.setMode('edit');
    buttons[8] = 0;
    buttons[9] = 1;
    poller.poll(10);
    poller.setMode('play');
    poller.poll(20);
    expect(onSystemButton).toHaveBeenCalledTimes(1);
    buttons[9] = 0;
    poller.poll(30);
    buttons[9] = 1;
    poller.poll(40);
    expect(onSystemButton).toHaveBeenLastCalledWith('pause', 0);
  });

  it('waits for a held Select to be released when a control set gives it back to the host', () => {
    const onSystemButton = vi.fn();
    const buttons = Array<number>(17).fill(0);
    const poller = new GamepadPoller({ getGamepads: () => [pad(0, buttons)], onSystemButton });
    poller.setMapping({ map: 'select' }, { map: 'button' });
    buttons[0] = 1;
    poller.poll(0);

    buttons[0] = 0;
    buttons[8] = 1;
    poller.setMapping(undefined, { talk: 'button' }, true);
    poller.poll(16);
    expect(onSystemButton).not.toHaveBeenCalled();

    buttons[8] = 0;
    poller.poll(32);
    buttons[8] = 1;
    poller.poll(48);
    expect(onSystemButton).toHaveBeenCalledExactlyOnceWith('back', 0);
  });

  it('recognizes a new Back press after sampling a released Select at a control set change', () => {
    const onSystemButton = vi.fn();
    const buttons = Array<number>(17).fill(0);
    const poller = new GamepadPoller({ getGamepads: () => [pad(0, buttons)], onSystemButton });
    poller.setMapping({ map: 'select' }, { map: 'button' });
    buttons[8] = 1;
    poller.poll(0);

    buttons[8] = 0;
    poller.setMapping(undefined, { talk: 'button' }, true);
    buttons[8] = 1;
    poller.poll(16);

    expect(onSystemButton).toHaveBeenCalledExactlyOnceWith('back', 0);
  });

  it('applies a dead zone and emits unchanged state only as a keepalive', () => {
    let now = 0;
    let current = pad(0, [1], [0.1, 0.1, 0, 0]);
    const frames = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => [current], now: () => now });
    poller.setMapping({ move: 'leftStick', jump: 'south' }, { move: 'stick', jump: 'button' });
    poller.onFrame(frames);

    poller.poll();
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { move: { x: 0, y: 0 }, jump: true } }));
    frames.mockClear();
    current = pad(0, [1], [0.5, 0, 0, 0]);
    now = 20;
    poller.poll();
    expect(frames).toHaveBeenCalledTimes(1);
    frames.mockClear();
    now = 200;
    poller.poll();
    expect(frames).not.toHaveBeenCalled();
    now = 300;
    poller.poll();
    expect(frames).toHaveBeenCalledTimes(1);
  });

  it('releases the old action when a control set changes', () => {
    const frames = vi.fn();
    let current = pad(0, [1]);
    const poller = new GamepadPoller({ getGamepads: () => [current], now: () => 10 });
    poller.setMapping(undefined, { attack: 'button' });
    poller.onFrame(frames);
    poller.poll();
    poller.setMapping(undefined, { talk: 'button' });
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { attack: false } }));
    poller.poll();
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { talk: false } }));
    current = pad(0, [0]);
    poller.poll(20);
    current = pad(0, [1]);
    poller.poll(30);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { talk: true } }));
  });

  it('cancels held input when a different control set has identical mappings', () => {
    const frames = vi.fn();
    let current = pad(0, [1]);
    const poller = new GamepadPoller({ getGamepads: () => [current], now: () => 10 });
    poller.setMapping(undefined, { confirm: 'button' });
    poller.onFrame(frames);
    poller.poll();
    poller.setMapping(undefined, { confirm: 'button' }, true);
    expect(frames).toHaveBeenLastCalledWith(
      expect.objectContaining({ cancelPending: true, actions: { confirm: false } }),
    );
    poller.poll();
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { confirm: false } }));
    current = pad(0, [0]);
    poller.poll(20);
    current = pad(0, [1]);
    poller.poll(30);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { confirm: true } }));
  });

  it.each([0, 1])('blocks an old D-pad hold from activating a direction binding (down = %i)', (down) => {
    let current = padWithDpad(1);
    const frames = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => [current], now: () => 10 });
    poller.setMapping({ move: 'dpad' }, { move: 'stick' });
    poller.onFrame(frames);
    poller.poll();
    current = padWithDpad(1, down);
    poller.poll(20);

    poller.setMapping({ confirm: 'up', back: 'down' }, { confirm: 'button', back: 'button' }, true);
    poller.poll(30);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { confirm: false, back: false } }));

    current = padWithDpad(1, 1);
    poller.poll(35);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { confirm: false, back: down === 0 } }));
    current = padWithDpad(0);
    poller.poll(40);
    current = padWithDpad(1);
    poller.poll(50);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { confirm: true, back: false } }));
  });

  it('blocks only held D-pad directions across successive control set changes', () => {
    let current = padWithDpad(1);
    const frames = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => [current], now: () => 10 });
    poller.setMapping({ confirm: 'up' }, { confirm: 'button' });
    poller.onFrame(frames);
    poller.poll();

    poller.setMapping({ move: 'dpad' }, { move: 'stick' }, true);
    poller.poll(20);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { move: { x: 0, y: 0 } } }));

    current = padWithDpad(1, 1);
    poller.poll(30);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { move: { x: 0, y: 1 } } }));

    poller.setMapping({ navigate: 'dpad' }, { navigate: 'stick' }, true);
    current = padWithDpad(0, 1);
    poller.poll(40);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { navigate: { x: 0, y: 0 } } }));

    current = padWithDpad(1, 1);
    poller.poll(50);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { navigate: { x: 0, y: -1 } } }));
  });

  it('accepts a fresh D-pad direction after a control set change while opposing holds are blocked', () => {
    let current = padWithDpad(1, 1);
    const frames = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => [current], now: () => 10 });
    poller.setMapping({ move: 'dpad' }, { move: 'stick' });
    poller.onFrame(frames);
    poller.poll();
    current = padWithDpad(0);
    poller.poll(11);
    current = padWithDpad(1, 1);
    poller.poll(12);

    poller.setMapping({ navigate: 'dpad' }, { navigate: 'stick' }, true);
    current = padWithDpad(1);
    poller.poll(20);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { navigate: { x: 0, y: 0 } } }));

    current = padWithDpad(1, 1);
    poller.poll(30);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { navigate: { x: 0, y: 1 } } }));
  });

  it('accepts a fresh direction when switching between D-pad stick bindings', () => {
    let current = padWithDpad(1, 1);
    const frames = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => [current], now: () => 10 });
    poller.setMapping({ move: 'dpad' }, { move: 'stick' });
    poller.onFrame(frames);
    poller.poll();

    poller.setMapping({ navigate: 'dpad' }, { navigate: 'stick' }, true);
    current = padWithDpad(1, 1, 1);
    poller.poll(20);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { navigate: { x: -1, y: 0 } } }));

    current = padWithDpad(0, 1, 1);
    poller.poll(30);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { navigate: { x: -1, y: 0 } } }));

    current = padWithDpad(1, 1, 1);
    poller.poll(40);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { navigate: { x: -1, y: -1 } } }));
  });

  it('reads a fresh face-diamond direction while ignoring the old held direction', () => {
    let current = pad(0, [0, 0, 1]);
    const frames = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => [current], now: () => 10 });
    poller.setMapping({ aim: 'faceDiamond' }, { aim: 'stick' });
    poller.onFrame(frames);
    poller.poll();

    poller.setMapping({ navigate: 'faceDiamond' }, { navigate: 'stick' }, true);
    current = pad(0, [0, 0, 1, 1]);
    poller.poll(20);

    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { navigate: { x: 0, y: -1 } } }));
  });

  it('claims a controller on fractional pressure from an axis-bound trigger', () => {
    const current = pad(0, [0, 0, 0, 0, 0, 0, 0.4]);
    const buttons = current.buttons.map((button) => ({ ...button, pressed: false }));
    const frames = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => [{ ...current, buttons }], now: () => 10 });
    poller.setMapping({ throttle: 'l2' }, { throttle: 'axis' });
    poller.onFrame(frames);

    poller.poll();

    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { throttle: 0.4 } }));
  });

  it.each(['control set', 'control set between polls', 'edit mode'])(
    'blocks a held D-pad direction first bound after changing %s',
    (change) => {
      let current = padWithDpad(1);
      const frames = vi.fn();
      const poller = new GamepadPoller({ getGamepads: () => [current], now: () => 10 });
      poller.setMapping({ confirm: 'south' }, { confirm: 'button' });
      poller.onFrame(frames);
      if (change === 'edit mode') {
        poller.setMode('edit');
        poller.setMode('play');
      } else {
        if (change === 'control set between polls') current = pad(0, [1]);
        poller.poll();
        current = padWithDpad(1);
      }

      poller.setMapping({ move: 'dpad' }, { move: 'stick' }, true);
      current = padWithDpad(1, 1);
      poller.poll(20);
      expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { move: { x: 0, y: 1 } } }));

      current = padWithDpad(0);
      poller.poll(30);
      current = padWithDpad(1);
      poller.poll(40);
      expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { move: { x: 0, y: -1 } } }));
    },
  );

  it('blocks directions held in edit mode even if the binding changes before the first play poll', () => {
    let current = padWithDpad(1);
    const frames = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => [current], now: () => 10 });
    poller.setMapping({ move: 'dpad' }, { move: 'stick' });
    poller.onFrame(frames);
    poller.setMode('edit');
    poller.setMode('play');

    poller.setMapping({ confirm: 'up' }, { confirm: 'button' }, true);
    poller.poll(20);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { confirm: false } }));

    poller.setMapping({ navigate: 'dpad' }, { navigate: 'stick' }, true);
    current = padWithDpad(1, 1);
    poller.poll(30);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { navigate: { x: 0, y: 1 } } }));

    current = padWithDpad(0);
    poller.poll(40);
    current = padWithDpad(1);
    poller.poll(50);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { navigate: { x: 0, y: -1 } } }));
  });

  it('blocks a direction held at a layout change before the controller claims a player', () => {
    const thirdPad = (up: number) => ({ ...padWithDpad(up), index: 2 });
    let pads = [pad(1, []), padWithDpad(0), thirdPad(0)];
    const frames = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => pads, now: () => 10 });
    poller.setMapping({ confirm: 'south' }, { confirm: 'button' });
    poller.onFrame(frames);
    poller.poll();

    pads = [pad(1, []), padWithDpad(1), thirdPad(1)];
    poller.setMapping({ confirm: 'up' }, { confirm: 'button' }, true);
    pads = [pad(1, [1]), padWithDpad(1), thirdPad(0)];
    poller.poll(20);
    expect(frames).toHaveBeenNthCalledWith(1, expect.objectContaining({ playerIndex: 0, actions: { confirm: false } }));
    expect(frames).toHaveBeenNthCalledWith(2, expect.objectContaining({ playerIndex: 1, actions: { confirm: false } }));

    pads = [pad(1, [1]), padWithDpad(0), thirdPad(0)];
    poller.poll(30);
    pads = [pad(1, [1]), padWithDpad(1), thirdPad(1)];
    poller.poll(40);
    expect(frames).toHaveBeenNthCalledWith(3, expect.objectContaining({ playerIndex: 1, actions: { confirm: true } }));
    expect(frames).toHaveBeenNthCalledWith(4, expect.objectContaining({ playerIndex: 2, actions: { confirm: true } }));
  });

  it('accepts a D-pad direction released at the control-set change and pressed before the next poll', () => {
    let current = padWithDpad(1);
    const frames = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => [current], now: () => 10 });
    poller.setMapping({ confirm: 'up' }, { confirm: 'button' });
    poller.onFrame(frames);
    poller.poll();

    current = padWithDpad(0);
    poller.setMapping({ move: 'dpad' }, { move: 'stick' }, true);
    current = padWithDpad(1);
    poller.poll(20);

    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { move: { x: 0, y: -1 } } }));
  });

  it('uses B for a named menu back binding and does not treat X as back', () => {
    let current = pad(0, [0, 1, 0]);
    const frames = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => [current], now: () => 10 });
    poller.setMapping({ confirm: 'south', back: 'east' }, { confirm: 'button', back: 'button' });
    poller.onFrame(frames);
    poller.poll();
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { confirm: false, back: true } }));
    current = pad(0, [0, 0, 1]);
    poller.poll(20);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { confirm: false, back: false } }));
  });

  it('exposes snapshots instead of frames in edit mode', () => {
    const frames = vi.fn();
    const snapshots = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => [pad(0, [1])], now: () => 1 });
    poller.setMapping({ jump: 'south' }, { jump: 'button' });
    poller.setMode('edit');
    poller.onFrame(frames);
    poller.onPadSnapshot(snapshots);
    poller.poll();
    expect(frames).not.toHaveBeenCalled();
    expect(snapshots).toHaveBeenCalledWith(expect.objectContaining({ playerIndex: 0 }));
  });

  it('releases held gamepad actions when the editor suspends play', () => {
    let current = pad(0, [1], [0.8, 0, 0, 0]);
    const frames = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => [current], now: () => 10 });
    poller.setMapping({ move: 'leftStick', jump: 'south' }, { move: 'stick', jump: 'button' });
    poller.onFrame(frames);
    poller.poll();
    expect(frames).toHaveBeenLastCalledWith(
      expect.objectContaining({ actions: { move: { x: 0.8, y: 0 }, jump: true } }),
    );
    poller.setMode('edit');
    expect(frames).toHaveBeenLastCalledWith(
      expect.objectContaining({ cancelPending: true, actions: { move: { x: 0, y: 0 }, jump: false } }),
    );
    frames.mockClear();
    poller.poll(20);
    expect(frames).not.toHaveBeenCalled();
    poller.setMode('play');
    poller.poll(30);
    expect(frames).toHaveBeenLastCalledWith(
      expect.objectContaining({ actions: { move: { x: 0, y: 0 }, jump: false } }),
    );
    current = pad(0, [0]);
    poller.poll(40);
    current = pad(0, [1], [0.8, 0, 0, 0]);
    poller.poll(50);
    expect(frames).toHaveBeenLastCalledWith(
      expect.objectContaining({ actions: { move: { x: 0.8, y: 0 }, jump: true } }),
    );
  });

  it('accepts a fresh press before the first play poll after its release in edit mode', () => {
    const withControls = (gamepad: Gamepad, opposing = false): Gamepad => {
      const buttons = [...gamepad.buttons];
      buttons[6] = { pressed: false, touched: true, value: 0.4 };
      buttons[12] = { pressed: true, touched: true, value: 1 };
      if (opposing) buttons[13] = { pressed: true, touched: true, value: 1 };
      return { ...gamepad, buttons };
    };
    let current = withControls(pad(0, [1], [0.8, 0, 0, 0]));
    const frames = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => [current], now: () => 10 });
    const mapping = { move: 'leftStick', jump: 'south', throttle: 'l2', navigate: 'dpad' } as const;
    const actions = { move: 'stick', jump: 'button', throttle: 'axis', navigate: 'stick' } as const;
    poller.setMapping(mapping, actions);
    poller.onFrame(frames);
    poller.poll();
    poller.setMode('edit');

    poller.setMapping(
      { move: 'leftStick', jump: 'south', navigate: 'dpad' },
      { move: 'stick', jump: 'button', navigate: 'stick' },
    );
    current = withControls(pad(0, [0], [0.8, 0, 0, 0]), true);
    poller.poll(20);
    poller.setMode('play');
    poller.setMapping(mapping, actions);
    current = withControls(pad(0, [1], [0.8, 0, 0, 0]));
    poller.poll(30);

    expect(frames).toHaveBeenCalledTimes(3);
    expect(frames).toHaveBeenLastCalledWith(
      expect.objectContaining({ actions: { move: { x: 0, y: 0 }, jump: true, throttle: 0, navigate: { x: 0, y: 0 } } }),
    );
    current = pad(0, [1]);
    poller.poll(40);
    current = withControls(pad(0, [1], [0.8, 0, 0, 0]));
    poller.poll(50);
    expect(frames).toHaveBeenLastCalledWith(
      expect.objectContaining({
        actions: { move: { x: 0.8, y: 0 }, jump: true, throttle: 0.4, navigate: { x: 0, y: -1 } },
      }),
    );
  });

  it('keeps opposing D-pad buttons blocked until both are released', () => {
    const withDpad = (up: number, down: number): Gamepad => {
      const buttons = Array<number>(14).fill(0);
      buttons[0] = 1;
      buttons[12] = up;
      buttons[13] = down;
      return pad(0, buttons);
    };
    let current = withDpad(1, 0);
    const frames = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => [current], now: () => 10 });
    poller.setMapping({ navigate: 'dpad' }, { navigate: 'stick' });
    poller.onFrame(frames);
    poller.poll();
    poller.setMode('edit');
    current = withDpad(1, 1);
    poller.setMode('play');
    poller.poll(20);
    current = withDpad(1, 0);
    poller.poll(30);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { navigate: { x: 0, y: 0 } } }));
    current = withDpad(0, 0);
    poller.poll(40);
    current = withDpad(1, 0);
    poller.poll(50);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { navigate: { x: 0, y: -1 } } }));
  });

  it('accepts a fresh horizontal axis while the unused vertical axis stays deflected', () => {
    let current = pad(0, [1], [0.8, 0.8, 0, 0]);
    const frames = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => [current], now: () => 10 });
    poller.setMapping({ horizontal: 'leftStick', jump: 'south' }, { horizontal: 'axis', jump: 'button' });
    poller.onFrame(frames);
    poller.poll();
    poller.setMode('edit');
    current = pad(0, [0], [0, 0.8, 0, 0]);
    poller.poll(20);
    poller.setMode('play');
    current = pad(0, [1], [0.8, 0.8, 0, 0]);
    poller.poll(30);

    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { horizontal: 0.8, jump: true } }));
  });

  it('keeps a trigger blocked when its action changes from a button to an axis', () => {
    const withTrigger = (jump: number, pressed: boolean, value: number): Gamepad => {
      const gamepad = pad(0, [jump]);
      const buttons = [...gamepad.buttons];
      buttons[6] = { pressed, touched: true, value };
      return { ...gamepad, buttons };
    };
    let current = withTrigger(1, true, 1);
    const frames = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => [current], now: () => 10 });
    poller.setMapping({ shoot: 'l2', jump: 'south' }, { shoot: 'button', jump: 'button' });
    poller.onFrame(frames);
    poller.poll();
    poller.setMode('edit');
    current = withTrigger(0, true, 1);
    poller.poll(20);
    poller.setMode('play');
    poller.setMapping({ throttle: 'l2', jump: 'south' }, { throttle: 'axis', jump: 'button' });
    current = withTrigger(1, false, 0.4);
    poller.poll(30);

    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { throttle: 0, jump: true } }));
    current = withTrigger(1, false, 0);
    poller.poll(40);
    current = withTrigger(1, false, 0.4);
    poller.poll(50);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { throttle: 0.4, jump: true } }));
  });

  it('waits for controls first pressed in edit mode to be released before play', () => {
    let current = pad(0, [1]);
    const frames = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => [current], now: () => 10 });
    poller.setMapping({ move: 'leftStick', jump: 'south' }, { move: 'stick', jump: 'button' });
    poller.onFrame(frames);
    poller.poll();
    current = pad(0, [0]);
    poller.poll(20);
    poller.setMode('edit');
    current = pad(0, [1], [0.8, 0, 0, 0]);
    poller.poll(30);
    poller.setMode('play');
    poller.poll(40);
    expect(frames).toHaveBeenLastCalledWith(
      expect.objectContaining({ actions: { move: { x: 0, y: 0 }, jump: false } }),
    );
    current = pad(0, [0]);
    poller.poll(50);
    current = pad(0, [1], [0.8, 0, 0, 0]);
    poller.poll(60);
    expect(frames).toHaveBeenLastCalledWith(
      expect.objectContaining({ actions: { move: { x: 0.8, y: 0 }, jump: true } }),
    );
  });

  it('keeps a partially pressed analog trigger blocked until it is released', () => {
    let current = pad(0, [1]);
    const frames = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => [current], now: () => 10 });
    poller.setMapping({ throttle: 'l2' }, { throttle: 'axis' });
    poller.onFrame(frames);
    poller.poll();
    poller.setMode('edit');
    const buttons = [...pad(0, [0]).buttons];
    buttons[6] = { pressed: false, touched: true, value: 0.4 };
    current = { ...pad(0, [0]), buttons };
    poller.poll(20);
    poller.setMode('play');
    poller.poll(30);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { throttle: 0 } }));
    current = pad(0, [0]);
    poller.poll(40);
    current = { ...pad(0, [0]), buttons };
    poller.poll(50);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { throttle: 0.4 } }));
  });

  it('waits for a partly held trigger to release when it becomes a button', () => {
    const buttons = [...pad(0, [1]).buttons];
    const pullTrigger = (value: number) => {
      buttons[6] = { pressed: value > 0.5, touched: value > 0, value };
    };
    const frames = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => [{ ...pad(0, [1]), buttons }] });
    poller.setMapping(undefined, { jump: 'button' });
    poller.onFrame(frames);

    pullTrigger(0.4);
    poller.poll(0);
    poller.setMapping({ shoot: 'l2' }, { shoot: 'button' }, true);
    poller.poll(16);
    pullTrigger(0.75);
    poller.poll(32);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { shoot: false } }));

    pullTrigger(0);
    poller.poll(48);
    pullTrigger(0.75);
    poller.poll(64);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { shoot: true } }));
  });

  it('blocks an unclaimed controller stick held when returning from edit mode', () => {
    let current = pad(0, [0]);
    const frames = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => [current], now: () => 10 });
    poller.setMapping({ move: 'leftStick', jump: 'south' }, { move: 'stick', jump: 'button' });
    poller.onFrame(frames);
    poller.setMode('edit');
    current = pad(0, [0], [0.8, 0, 0, 0]);
    poller.poll(20);
    poller.setMode('play');
    current = pad(0, [1], [0.8, 0, 0, 0]);
    poller.poll(30);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { move: { x: 0, y: 0 }, jump: true } }));
    current = pad(0, [0]);
    poller.poll(40);
    current = pad(0, [1], [0.8, 0, 0, 0]);
    poller.poll(50);
    expect(frames).toHaveBeenLastCalledWith(
      expect.objectContaining({ actions: { move: { x: 0.8, y: 0 }, jump: true } }),
    );
  });

  it('releases a player claim when its controller disconnects', () => {
    let pads: Gamepad[] = [pad(3, [1])];
    const frames = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => pads, now: () => 1 });
    poller.setMapping({ jump: 'south' }, { jump: 'button' });
    poller.onFrame(frames);
    poller.poll();
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ playerIndex: 0 }));

    pads = [];
    poller.poll(2);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ playerIndex: 0, actions: { jump: false } }));
    pads = [pad(7, [1])];
    poller.poll(3);

    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ playerIndex: 0 }));
  });
});
