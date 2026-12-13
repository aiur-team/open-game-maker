import duskHelm from '@ogm/contracts/fixtures/live-builds/manifests/dusk-helm.json' with { type: 'json' };
import goblinCellar from '@ogm/contracts/fixtures/live-builds/manifests/goblin-cellar.json' with { type: 'json' };
import { gameManifestSchema } from '@ogm/contracts/game';
import { describe, expect, it, vi } from 'vitest';
import { MAX_PLAYERS } from '@ogm/contracts/input';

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
      pressed: (buttons[button] ?? 0) > 0.5,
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
  it('can stop polling from a modal snapshot callback', () => {
    const raf = vi.fn<(callback: FrameRequestCallback) => number>().mockReturnValue(1);
    const poller = new GamepadPoller({ getGamepads: () => [pad(0, [1])], raf, cancelRaf: vi.fn() });
    poller.captureSnapshots((_snapshot, armed) => {
      if (armed) poller.stop();
    });
    poller.start();
    raf.mock.calls[0]![0](0);
    expect(raf).toHaveBeenCalledOnce();
  });

  it('gives a modal exclusive pad snapshots and blocks its held buttons until release', () => {
    const frames = vi.fn();
    const snapshots = vi.fn();
    let current = pad(0, [1]);
    const poller = new GamepadPoller({ getGamepads: () => [current], now: () => 10 });
    poller.setMapping({ go: 'south' }, { go: 'button' });
    poller.onFrame(frames);
    poller.poll();

    const release = poller.captureSnapshots(snapshots);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { go: false }, cancelPending: true }));
    expect(snapshots).toHaveBeenLastCalledWith(expect.objectContaining({ deviceIndex: 0 }), false);
    frames.mockClear();
    poller.poll(20);
    expect(snapshots).toHaveBeenLastCalledWith(expect.objectContaining({ deviceIndex: 0 }), true);
    expect(frames).not.toHaveBeenCalled();

    release();
    poller.poll(30);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { go: false } }));
    current = pad(0, [0]);
    poller.poll(40);
    current = pad(0, [1]);
    poller.poll(50);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { go: true } }));
  });

  it.each([true, false])('consumes modal system presses through dismissal with an initial claim of %s', (claimed) => {
    const onSystemButton = vi.fn();
    let current = pad(0, claimed ? [1] : []);
    const poller = new GamepadPoller({ getGamepads: () => [current], onSystemButton });
    poller.setSystemButtons({ pause: ['start', 'menu'], back: 'select' });
    poller.poll(0);

    const release = poller.captureSnapshots(({ buttons }, armed) => {
      if (armed && buttons[9]) release();
    });
    const systemButtons = Array<number>(17).fill(0);
    systemButtons[8] = 1;
    systemButtons[16] = 1;
    current = pad(0, systemButtons);
    poller.poll(10);
    expect(onSystemButton).not.toHaveBeenCalled();

    systemButtons[9] = 1;
    current = pad(0, systemButtons);
    poller.poll(20);
    poller.poll(30);
    expect(onSystemButton).not.toHaveBeenCalled();

    current = pad(0, []);
    poller.poll(40);
    systemButtons[9] = 0;
    current = pad(0, systemButtons);
    poller.poll(50);
    expect(onSystemButton.mock.calls).toEqual([
      ['pause', 0, { deviceIndex: 0, button: 'menu' }],
      ['back', 0, { deviceIndex: 0, button: 'select' }],
    ]);
  });

  it('releases peer game actions while a dialog owns the document controller', () => {
    let current = pad(0, [1]);
    const options = { getGamepads: () => [current], raf: () => 1, cancelRaf: vi.fn(), now: () => 10 };
    const owner = new GamepadPoller(options);
    const peer = new GamepadPoller(options);
    const otherDocument = new GamepadPoller({ ...options, document: document.implementation.createHTMLDocument() });
    const peerFrames = vi.fn();
    const otherFrames = vi.fn();
    peer.setMapping({ jump: 'south', accept: 'start' }, { jump: 'button', accept: 'button' });
    otherDocument.setMapping({ accept: 'start' }, { accept: 'button' });
    peer.onFrame(peerFrames);
    otherDocument.onFrame(otherFrames);
    peer.start();
    otherDocument.start();
    peer.poll();

    const release = owner.captureSnapshots(({ buttons }, armed) => {
      if (armed && buttons[9]) release();
    });
    try {
      expect(peerFrames).toHaveBeenLastCalledWith(
        expect.objectContaining({ actions: { jump: false, accept: false }, cancelPending: true }),
      );
      peerFrames.mockClear();
      const start = Array<number>(10).fill(0);
      start[9] = 1;
      current = pad(0, start);
      peer.poll(20);
      otherDocument.poll(20);
      expect(peerFrames).not.toHaveBeenCalled();
      expect(otherFrames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { accept: true } }));

      owner.poll(20);
      peer.poll(20);
      expect(peerFrames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { jump: false, accept: false } }));
      current = pad(0, []);
      peer.poll(30);
      current = pad(0, start);
      peer.poll(40);
      expect(peerFrames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { jump: false, accept: true } }));
    } finally {
      release();
      peer.stop();
      otherDocument.stop();
    }
  });

  it('blocks controls held at dismissal through the first startup mapping', () => {
    const buttons = Array<number>(14).fill(0);
    buttons[0] = 1;
    buttons[13] = 1;
    const held = pad(0, buttons, [0.8, 0, 0, 0]);
    let current = held;
    const frames = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => [current], now: () => 10 });
    poller.onFrame(frames);
    poller.captureSnapshots(vi.fn())();
    poller.poll();

    poller.setMapping(
      { jump: 'south', direction: 'dpad', move: 'leftStick' },
      {
        jump: 'button',
        direction: 'stick',
        move: 'stick',
      },
    );
    poller.poll(20);
    expect(frames).toHaveBeenLastCalledWith(
      expect.objectContaining({ actions: { jump: false, direction: { x: 0, y: 0 }, move: { x: 0, y: 0 } } }),
    );

    current = pad(0, []);
    poller.poll(30);
    current = held;
    poller.poll(40);
    expect(frames).toHaveBeenLastCalledWith(
      expect.objectContaining({ actions: { jump: true, direction: { x: 0, y: 1 }, move: { x: 0.8, y: 0 } } }),
    );
  });

  it('does not let sub-button drift claim the first player seat at dialog dismissal', () => {
    const drifting = pad(0, [0, 0, 0, 0, 0, 0, 0.25]);
    const heldButton = pad(1, [1]);
    let pads: (Gamepad | null)[] = [drifting, heldButton];
    const frames = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => pads, now: () => 10 });
    poller.onFrame(frames);

    poller.captureSnapshots(vi.fn())();
    poller.setMapping({ jump: 'south', brake: 'l2' }, { jump: 'button', brake: 'axis' });
    poller.poll(10);
    expect(frames).toHaveBeenLastCalledWith(
      expect.objectContaining({ playerIndex: 0, actions: { jump: false, brake: 0 } }),
    );

    pads = [drifting, pad(1, [])];
    poller.poll(20);
    pads = [drifting, pad(1, [1])];
    poller.poll(30);
    expect(frames).toHaveBeenLastCalledWith(
      expect.objectContaining({ playerIndex: 0, actions: { jump: true, brake: 0 } }),
    );

    pads = [pad(0, []), pad(1, [])];
    poller.poll(40);
    pads = [pad(0, [1, 0, 0, 0, 0, 0, 0.25]), pad(1, [])];
    poller.poll(50);
    expect(frames).toHaveBeenLastCalledWith(
      expect.objectContaining({ playerIndex: 1, actions: { jump: true, brake: 0.25 } }),
    );
  });

  it('blocks a partly held trigger when the mapping changes from a button to an axis after dismissal', () => {
    const held = pad(0, [0, 0, 0, 0, 0, 0, 0.25]);
    let current = pad(0, [1]);
    const poller = new GamepadPoller({ getGamepads: () => [current], now: () => 10 });
    const frames = vi.fn();
    poller.onFrame(frames);
    poller.setMapping({ brake: 'l2' }, { brake: 'button' });
    poller.poll(10);

    const release = poller.captureSnapshots(vi.fn());
    current = held;
    release();
    poller.setMapping({ brake: 'l2' }, { brake: 'axis' });
    poller.poll(20);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { brake: 0 } }));

    current = pad(0, []);
    poller.poll(30);
    current = held;
    poller.poll(40);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { brake: 0.25 } }));
  });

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
      expect(onSystemButton).toHaveBeenCalledExactlyOnceWith('back', 0, { deviceIndex: 0, button: 'select' });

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

  it('preserves an explicitly shared rig binding on the face diamond', () => {
    const buttons = Array<number>(17).fill(0);
    buttons[HOST_BUTTONS.indexOf('east')] = 1;
    const frames = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => [pad(0, buttons)] });
    poller.setMapping({ aim: 'faceDiamond', attack: 'east' }, { aim: 'stick', attack: 'button' });
    poller.onFrame(frames);
    poller.poll(0);

    expect(frames).toHaveBeenLastCalledWith(
      expect.objectContaining({ actions: { aim: { x: 1, y: 0 }, attack: true } }),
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
    { held: 'D-pad', up: 1, axes: [0, 0, 0, 0], expected: { x: 0.8, y: 0 } },
    { held: 'stick', up: 0, axes: [0.8, 0, 0, 0], expected: { x: 0, y: -1 } },
  ])('accepts the other movement input while the $held stays held across a remap', ({ up, axes, expected }) => {
    const initial = padWithDpad(up);
    const buttons = [...initial.buttons];
    buttons[0] = { pressed: true, touched: true, value: 1 };
    let current: Gamepad = { ...initial, axes, buttons };
    const frames = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => [current] });
    poller.setMapping({ move: 'leftStick' }, { move: 'stick' });
    poller.onFrame(frames);
    poller.poll(0);

    poller.setMapping({ navigate: 'leftStick' }, { navigate: 'stick' }, true);
    current = { ...padWithDpad(1), axes: [0.8, 0, 0, 0] };
    poller.poll(16);

    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { navigate: expected } }));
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
      ['pause', 0, { deviceIndex: 0, button: 'start' }],
      ['back', 0, { deviceIndex: 0, button: 'select' }],
    ]);
  });

  it('ignores unused overrides when reserving the D-pad and Select', () => {
    const buttons = Array<number>(17).fill(0);
    buttons[8] = 1;
    buttons[12] = 1;
    const onSystemButton = vi.fn();
    const onFrame = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => [pad(0, buttons)], onSystemButton });
    poller.setMapping({ oldMove: 'dpad', oldMap: 'select' }, { move: 'stick' });
    poller.onFrame(onFrame);
    poller.poll(0);

    expect(onSystemButton).toHaveBeenCalledExactlyOnceWith('back', 0, { deviceIndex: 0, button: 'select' });
    expect(onFrame).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ actions: { move: { x: 0, y: -1 } } }));
  });

  it('requires a fresh press when a profile gives a held Menu button a system role', () => {
    const buttons = Array<number>(17).fill(0);
    buttons[16] = 1;
    const onSystemButton = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => [pad(2, buttons)], onSystemButton });
    poller.poll(0);
    poller.setSystemButtons({ pause: ['start', 'menu'] });
    poller.poll(16);
    expect(onSystemButton).not.toHaveBeenCalled();
    buttons[16] = 0;
    poller.poll(32);
    buttons[16] = 1;
    poller.poll(48);
    expect(onSystemButton).toHaveBeenCalledExactlyOnceWith('pause', 0, { deviceIndex: 2, button: 'menu' });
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
    expect(onSystemButton).toHaveBeenCalledExactlyOnceWith('pause', 0, { deviceIndex: 0, button: 'start' });
    buttons = Array<number>(17).fill(0);
    buttons[8] = 1;
    buttons[16] = 1;
    poller.poll(20);
    expect(onSystemButton).toHaveBeenCalledTimes(2);
    expect(onSystemButton).toHaveBeenLastCalledWith('pause', 0, { deviceIndex: 0, button: 'menu' });
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { map: true } }));
  });

  it('routes unbound Select to Back and does not replay a Start held in edit mode', () => {
    const onSystemButton = vi.fn();
    const buttons = Array<number>(17).fill(0);
    const poller = new GamepadPoller({ getGamepads: () => [pad(0, buttons)], onSystemButton });
    buttons[8] = 1;
    poller.poll(0);
    expect(onSystemButton).toHaveBeenCalledExactlyOnceWith('back', 0, { deviceIndex: 0, button: 'select' });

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
    expect(onSystemButton).toHaveBeenLastCalledWith('pause', 0, { deviceIndex: 0, button: 'start' });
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
    expect(onSystemButton).toHaveBeenCalledExactlyOnceWith('back', 0, { deviceIndex: 0, button: 'select' });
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

    expect(onSystemButton).toHaveBeenCalledExactlyOnceWith('back', 0, { deviceIndex: 0, button: 'select' });
  });

  it('keeps a fresh Back press when Back stays system-owned across a control set change', () => {
    const onSystemButton = vi.fn();
    const buttons = Array<number>(17).fill(0);
    buttons[0] = 1;
    const poller = new GamepadPoller({ getGamepads: () => [pad(0, buttons)], onSystemButton });
    poller.setMapping(undefined, { jump: 'button' });
    poller.poll(0);

    buttons[8] = 1;
    poller.setMapping(undefined, { talk: 'button' }, true);
    poller.poll(16);

    expect(onSystemButton).toHaveBeenCalledExactlyOnceWith('back', 0, { deviceIndex: 0, button: 'select' });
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

  it('identifies the device when a disconnected pad releases its held actions', () => {
    const select = Array<number>(9).fill(0);
    const start = Array<number>(10).fill(0);
    select[8] = 1;
    start[9] = 1;
    const first = pad(3, select);
    let pads = [first, pad(7, start)];
    const bindings = { accept: 'select', cancel: 'start' } as const;
    const frames = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => pads, now: () => 10 });
    poller.setMapping(bindings, { accept: 'button', cancel: 'button' });
    poller.onFrame(frames);
    poller.poll();
    expect(frames).toHaveBeenLastCalledWith({
      playerIndex: 1,
      tick: 10,
      source: 'gamepad',
      browserGamepad: { deviceIndex: 7, bindings, sampledAt: performance.timeOrigin + 10 },
      actions: { accept: false, cancel: true },
    });

    pads = [first];
    poller.poll(20);
    expect(frames).toHaveBeenLastCalledWith({
      playerIndex: 1,
      tick: 20,
      source: 'gamepad',
      browserGamepad: { deviceIndex: 7, bindings, sampledAt: performance.timeOrigin + 20 },
      actions: { accept: false, cancel: false },
    });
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

  it('releases gameplay actions on edit and waits for physical release before playing again', () => {
    let current = pad(0, [1]);
    const frames = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => [current], now: () => 1 });
    poller.setMapping({ jump: 'south' }, { jump: 'button' });
    poller.onFrame(frames);
    poller.poll();
    poller.setMode('edit');
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ cancelPending: true, actions: { jump: false } }));
    poller.setMode('play');
    poller.poll(2);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { jump: false } }));
    current = pad(0, [0]);
    poller.poll(3);
    current = pad(0, [1]);
    poller.poll(4);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { jump: true } }));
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

  it('does not carry a button first pressed in edit mode into play', () => {
    let current = pad(0, [0]);
    const frames = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => [current], now: () => 1 });
    poller.setMapping({ jump: 'south' }, { jump: 'button' });
    poller.onFrame(frames);
    poller.setMode('edit');
    poller.poll();
    current = pad(0, [1]);
    poller.poll(2);
    poller.setMode('play');
    poller.poll(3);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { jump: false } }));
    current = pad(0, [0]);
    poller.poll(4);
    current = pad(0, [1]);
    poller.poll(5);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { jump: true } }));
  });

  it('suppresses a held button on a controller connected just before play', () => {
    let pads: Gamepad[] = [];
    const frames = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => pads, now: () => 1 });
    poller.setMapping({ jump: 'south' }, { jump: 'button' });
    poller.onFrame(frames);
    poller.setMode('edit');
    pads = [pad(2, [1])];
    poller.setMode('play'); // No edit-mode poll has claimed this newly connected controller.
    poller.poll(2);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { jump: false } }));
    pads = [pad(2, [0])];
    poller.poll(3);
    pads = [pad(2, [1])];
    poller.poll(4);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { jump: true } }));
  });

  it('suppresses editor-held controls added by the gameplay layout after Play', () => {
    let current = pad(0, [1, 0, 1], [0.8, 0, 0, 0]);
    const frames = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => [current], now: () => 1 });
    poller.setMapping({ confirm: 'south' }, { confirm: 'button' });
    poller.onFrame(frames);
    poller.setMode('edit');
    poller.poll();
    poller.setMode('play');
    poller.poll(2);

    poller.setMapping({ move: 'leftStick', attack: 'west' }, { move: 'stick', attack: 'button' }, true);
    poller.poll(3);
    expect(frames).toHaveBeenLastCalledWith(
      expect.objectContaining({ actions: { move: { x: 0, y: 0 }, attack: false } }),
    );

    current = pad(0, []);
    poller.poll(4);
    current = pad(0, [0, 0, 1], [0.8, 0, 0, 0]);
    poller.poll(5);
    expect(frames).toHaveBeenLastCalledWith(
      expect.objectContaining({ actions: { move: { x: 0.8, y: 0 }, attack: true } }),
    );
  });

  it('waits for both stick axes to return to neutral across a layout change', () => {
    let current = pad(0, [1]);
    const frames = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => [current], now: () => 1 });
    poller.setMapping({ steer: 'leftStick' }, { steer: 'axis' });
    poller.onFrame(frames);
    poller.setMode('edit');
    poller.poll();

    current = pad(0, [], [0, 0.8, 0, 0]);
    poller.setMode('play');
    poller.poll(2);
    poller.setMapping({ move: 'leftStick' }, { move: 'stick' }, true);
    poller.poll(3);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { move: { x: 0, y: 0 } } }));

    current = pad(0, []);
    poller.poll(4);
    current = pad(0, [], [0, 0.8, 0, 0]);
    poller.poll(5);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { move: { x: 0, y: 0.8 } } }));
  });

  it('blocks opposing D-pad buttons first held in edit mode', () => {
    const directions = Array<number>(16).fill(0);
    directions[12] = 1;
    directions[13] = 1;
    let current = pad(0, directions);
    const frames = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => [current], now: () => 1 });
    poller.setMapping({ move: 'dpad' }, { move: 'stick' });
    poller.onFrame(frames);
    poller.setMode('edit');
    poller.poll();

    poller.setMode('play');
    directions[12] = 0;
    current = pad(0, directions);
    poller.poll(2);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { move: { x: 0, y: 0 } } }));

    current = pad(0, []);
    poller.poll(3);
    current = pad(0, directions);
    poller.poll(4);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { move: { x: 0, y: 1 } } }));
  });

  it('blocks a held stick on an unclaimed controller when a player slot opens', () => {
    const occupied = Array.from({ length: MAX_PLAYERS }, (_, index) => pad(index + 1, [1]));
    const waitingIndex = MAX_PLAYERS + 1;
    let pads = occupied;
    const frames = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => pads, now: () => 1 });
    poller.setMapping({ move: 'leftStick', jump: 'south' }, { move: 'stick', jump: 'button' });
    poller.onFrame(frames);
    poller.poll();
    poller.setMode('edit');
    pads = [...pads, pad(waitingIndex, [], [0.8, 0, 0, 0])];
    poller.setMode('play');

    pads = [...occupied.slice(1), pad(waitingIndex, [1], [0.8, 0, 0, 0])];
    poller.poll(2);
    expect(frames).toHaveBeenLastCalledWith(
      expect.objectContaining({ playerIndex: 0, actions: { move: { x: 0, y: 0 }, jump: true } }),
    );
    pads = [...occupied.slice(1), pad(waitingIndex, [1])];
    poller.poll(3);
    pads = [...occupied.slice(1), pad(waitingIndex, [1], [0.8, 0, 0, 0])];
    poller.poll(4);
    expect(frames).toHaveBeenLastCalledWith(
      expect.objectContaining({ playerIndex: 0, actions: { move: { x: 0.8, y: 0 }, jump: true } }),
    );
  });

  it('unblocks a horizontal axis when its horizontal input is released', () => {
    let current = pad(0, [1], [0, 0, 0.8, 0.8]);
    const frames = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => [current], now: () => 1 });
    poller.setMapping({ steer: 'rightStick', jump: 'south' }, { steer: 'axis', jump: 'button' });
    poller.onFrame(frames);
    poller.poll();
    poller.setMode('edit');
    poller.setMode('play');

    current = pad(0, [1], [0, 0, 0, 0.8]);
    poller.poll(2);
    current = pad(0, [1], [0, 0, 0.6, 0.8]);
    poller.poll(3);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { steer: 0.6, jump: false } }));
  });

  it('observes a stick release from an unclaimed controller', () => {
    const occupied = Array.from({ length: MAX_PLAYERS }, (_, index) => pad(index, [1]));
    const waiting = MAX_PLAYERS;
    let pads = occupied;
    const frames = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => pads, now: () => 1 });
    poller.setMapping({ move: 'leftStick', jump: 'south' }, { move: 'stick', jump: 'button' });
    poller.onFrame(frames);
    poller.poll();
    poller.setMode('edit');
    pads = [...occupied, pad(waiting, [], [0.8, 0, 0, 0])];
    poller.setMode('play');

    pads = [...occupied, pad(waiting, [])];
    poller.poll(2);
    pads = [...occupied.slice(1), pad(waiting, [1], [0.8, 0, 0, 0])];
    poller.poll(3);
    expect(frames).toHaveBeenLastCalledWith(
      expect.objectContaining({ playerIndex: 0, actions: { move: { x: 0.8, y: 0 }, jump: true } }),
    );
  });

  it('blocks held sticks and axes on an unclaimed controller until they are released', () => {
    let pads: Gamepad[] = [];
    const frames = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => pads, now: () => 1 });
    poller.setMapping(
      { move: 'leftStick', steer: 'rightStick', jump: 'south' },
      {
        move: 'stick',
        steer: 'axis',
        jump: 'button',
      },
    );
    poller.onFrame(frames);
    poller.setMode('edit');
    pads = [pad(3, [], [0.5, -0.5, 0.6, 0])];
    poller.poll(); // The held stick alone does not claim the controller.
    poller.setMode('play');
    pads = [pad(3, [1], [0.5, -0.5, 0.6, 0])];
    poller.poll(2); // A claims it, but the held sticks must remain neutral.
    expect(frames).toHaveBeenLastCalledWith(
      expect.objectContaining({ playerIndex: 0, actions: { move: { x: 0, y: 0 }, steer: 0, jump: true } }),
    );
    pads = [pad(3, [1])];
    poller.poll(3);
    pads = [pad(3, [1], [0.5, -0.5, 0.6, 0])];
    poller.poll(4);
    expect(frames).toHaveBeenLastCalledWith(
      expect.objectContaining({ playerIndex: 0, actions: { move: { x: 0.5, y: -0.5 }, steer: 0.6, jump: true } }),
    );

    // A disconnected, unclaimed pad must not leave blocked bindings on its reused device index.
    poller.setMode('edit');
    pads = [pad(3, [1]), pad(7, [], [0.5, 0, 0, 0])];
    poller.setMode('play');
    pads = [pad(3, [1])];
    poller.poll(5);
    pads = [pad(3, [1]), pad(7, [1], [0.5, 0, 0, 0])];
    poller.poll(6);
    expect(frames).toHaveBeenLastCalledWith(
      expect.objectContaining({ playerIndex: 1, actions: { move: { x: 0.5, y: 0 }, steer: 0, jump: true } }),
    );
  });

  it('keeps a partially depressed analog trigger blocked until its value returns to zero', () => {
    const withTrigger = (value: number) => {
      const controller = pad(0, [1, 0, 0, 0, 0, 0, value]);
      Object.assign(controller.buttons[6]!, { pressed: false });
      return controller;
    };
    let current = withTrigger(0.25);
    const frames = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => [current], now: () => 1 });
    poller.setMapping({ throttle: 'l2', jump: 'south' }, { throttle: 'axis', jump: 'button' });
    poller.onFrame(frames);
    poller.setMode('edit');
    poller.poll();
    poller.setMode('play');
    poller.poll(2);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { throttle: 0, jump: false } }));
    current = withTrigger(0);
    poller.poll(3);
    current = withTrigger(0.25);
    poller.poll(4);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { throttle: 0.25, jump: false } }));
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

  it('scans on visible resume events only while started', () => {
    const getGamepads = vi.fn<() => readonly Gamepad[]>().mockReturnValue([]);
    const cancelRaf = vi.fn();
    const raf = vi.fn(() => 1);
    const frames = vi.fn();
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const poller = new GamepadPoller({ getGamepads, cancelRaf, raf, now: () => 10 });
    poller.setMapping(undefined, { jump: 'button' });
    poller.onFrame(frames);

    function dispatchResumeEvents(): void {
      document.dispatchEvent(new Event('resume'));
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    }

    poller.start();
    poller.start();
    try {
      getGamepads.mockReturnValue([pad(3, [1])]);
      dispatchResumeEvents();
      expect(getGamepads).not.toHaveBeenCalled();

      visibility.mockReturnValue('visible');
      window.dispatchEvent(new PageTransitionEvent('pageshow'));
      expect(getGamepads).not.toHaveBeenCalled();

      dispatchResumeEvents();
      expect(getGamepads).toHaveBeenCalledTimes(3);
      expect(frames).toHaveBeenCalledExactlyOnceWith({
        playerIndex: 0,
        tick: 10,
        source: 'gamepad',
        browserGamepad: { deviceIndex: 3, bindings: { jump: 'south' }, sampledAt: performance.timeOrigin + 10 },
        actions: { jump: true },
      });
      expect(raf).toHaveBeenCalledTimes(1);

      poller.stop();
      dispatchResumeEvents();
      expect(getGamepads).toHaveBeenCalledTimes(3);
      expect(cancelRaf).toHaveBeenCalledExactlyOnceWith(1);
    } finally {
      poller.stop();
    }
  });

  it('rescans only on resume events from the controller capture document', () => {
    const iframe = document.body.appendChild(document.createElement('iframe'));
    const ownerDocument = iframe.contentDocument!;
    const ownerWindow = iframe.contentWindow!;
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    vi.spyOn(ownerDocument, 'visibilityState', 'get').mockReturnValue('visible');
    const getGamepads = vi.fn(() => []);
    const poller = new GamepadPoller({ document: ownerDocument, getGamepads, raf: () => 1, cancelRaf: vi.fn() });
    poller.start();
    try {
      document.dispatchEvent(new Event('resume'));
      expect(getGamepads).not.toHaveBeenCalled();
      ownerDocument.dispatchEvent(new Event('resume'));
      ownerWindow.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
      expect(getGamepads).toHaveBeenCalledTimes(2);
    } finally {
      poller.stop();
      iframe.remove();
    }
  });
});
