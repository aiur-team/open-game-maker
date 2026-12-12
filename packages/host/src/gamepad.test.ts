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

  it('assigns stick and button defaults in declaration order', () => {
    expect(defaultGamepadMapping({ move: 'stick', jump: 'button', attack: 'button', use: 'button' })).toEqual({
      move: 'leftStick',
      jump: 'south',
      attack: 'west',
      use: 'east',
    });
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

  it.each([
    {
      from: 'leftStickY' as const,
      fromKind: 'axis' as const,
      to: 'leftStick' as const,
      toKind: 'stick' as const,
      neutral: { x: 0, y: 0 },
      active: { x: 0, y: -0.7 },
    },
    {
      from: 'leftStickX' as const,
      fromKind: 'axis' as const,
      to: 'leftStick' as const,
      toKind: 'stick' as const,
      neutral: { x: 0, y: 0 },
      active: { x: 0, y: -0.7 },
    },
    {
      from: 'leftStick' as const,
      fromKind: 'axis' as const,
      to: 'leftStick' as const,
      toKind: 'stick' as const,
      neutral: { x: 0, y: 0 },
      active: { x: 0, y: -0.7 },
    },
    {
      from: 'leftStick' as const,
      fromKind: 'stick' as const,
      to: 'leftStickY' as const,
      toKind: 'axis' as const,
      neutral: 0,
      active: -0.7,
    },
  ])(
    'waits for a device stick to return to neutral when player zero changes from $from ($fromKind) to $to ($toKind)',
    ({ from, fromKind, to, toKind, neutral, active }) => {
      const frames = vi.fn();
      let current = pad(3, [1], [0, -0.7, 0, 0]);
      const poller = new GamepadPoller({ getGamepads: () => [current] });
      poller.setExternalMapping({ before: from }, { before: fromKind });
      poller.onFrame(frames);
      poller.poll(10);
      poller.setExternalMapping({ after: to }, { after: toKind }, true);
      poller.poll(20);
      expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ playerIndex: 0, actions: { after: neutral } }));
      current = pad(3, [1]);
      poller.poll(30);
      current = pad(3, [1], [0, -0.7, 0, 0]);
      poller.poll(40);
      expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { after: active } }));
    },
  );

  it.each([
    { lastY: 0, transitionY: -0.7, expectedY: 0 },
    { lastY: -0.7, transitionY: 0, expectedY: -0.4 },
  ])('reads the physical stick at remap after last polling Y=$lastY', ({ lastY, transitionY, expectedY }) => {
    const frames = vi.fn();
    let current = pad(3, [1], [0, lastY, 0, 0]);
    const poller = new GamepadPoller({ getGamepads: () => [current] });
    poller.setExternalMapping({ before: 'leftStickY' }, { before: 'axis' });
    poller.onFrame(frames);
    poller.poll(10);

    current = pad(3, [1], [0, transitionY, 0, 0]);
    poller.setExternalMapping({ after: 'leftStick' }, { after: 'stick' }, true);
    current = pad(3, [1], [0, -0.4, 0, 0]);
    poller.poll(20);

    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { after: { x: 0, y: expectedY } } }));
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
