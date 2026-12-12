import { describe, expect, it, vi } from 'vitest';

import { GamepadPoller } from './gamepad.js';

function pad(index: number, buttons: number[], axes = [0, 0, 0, 0]): Gamepad {
  return {
    id: `pad-${index}`,
    index,
    connected: true,
    mapping: 'standard',
    timestamp: 0,
    axes,
    buttons: Array.from({ length: 16 }, (_, button) => ({
      pressed: (buttons[button] ?? 0) > 0.5,
      touched: (buttons[button] ?? 0) > 0,
      value: buttons[button] ?? 0,
    })),
    vibrationActuator: null,
  } as unknown as Gamepad;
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
    poller.setMapping({ go: 'a' }, { go: 'button' });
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

  it('releases peer game actions while a dialog owns the document controller', () => {
    let current = pad(0, [1]);
    const options = { getGamepads: () => [current], raf: () => 1, cancelRaf: vi.fn(), now: () => 10 };
    const owner = new GamepadPoller(options);
    const peer = new GamepadPoller(options);
    const otherDocument = new GamepadPoller({ ...options, document: document.implementation.createHTMLDocument() });
    const peerFrames = vi.fn();
    const otherFrames = vi.fn();
    peer.setMapping({ jump: 'a', accept: 'start' }, { jump: 'button', accept: 'button' });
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
      { jump: 'a', direction: 'dpad', move: 'leftStick' },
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
    poller.setMapping({ jump: 'a', brake: 'lt' }, { jump: 'button', brake: 'axis' });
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
    poller.setMapping({ brake: 'lt' }, { brake: 'button' });
    poller.poll(10);

    const release = poller.captureSnapshots(vi.fn());
    current = held;
    release();
    poller.setMapping({ brake: 'lt' }, { brake: 'axis' });
    poller.poll(20);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { brake: 0 } }));

    current = pad(0, []);
    poller.poll(30);
    current = held;
    poller.poll(40);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { brake: 0.25 } }));
  });

  it('claims pads in order and maps declared actions', () => {
    let pads: (Gamepad | null)[] = [pad(3, [1])];
    const frames = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => pads, now: () => 10 });
    poller.setMapping({ move: 'leftStick', jump: 'a' }, { move: 'stick', jump: 'button' });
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
    poller.setMapping({ move: 'leftStick', jump: 'a' }, { move: 'stick', jump: 'button' });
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

  it('uses B for a named menu back binding and does not treat X as back', () => {
    let current = pad(0, [0, 1, 0]);
    const frames = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => [current], now: () => 10 });
    poller.setMapping({ confirm: 'a', back: 'b' }, { confirm: 'button', back: 'button' });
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
    poller.setMapping({ jump: 'a' }, { jump: 'button' });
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
    poller.setMapping({ move: 'leftStick', jump: 'a' }, { move: 'stick', jump: 'button' });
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
    const mapping = { move: 'leftStick', jump: 'a', throttle: 'lt', navigate: 'dpad' };
    const actions = { move: 'stick', jump: 'button', throttle: 'axis', navigate: 'stick' } as const;
    poller.setMapping(mapping, actions);
    poller.onFrame(frames);
    poller.poll();
    poller.setMode('edit');

    poller.setMapping(
      { move: 'leftStick', jump: 'a', navigate: 'dpad' },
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
    poller.setMapping({ horizontal: 'leftStick', jump: 'a' }, { horizontal: 'axis', jump: 'button' });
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
    poller.setMapping({ shoot: 'lt', jump: 'a' }, { shoot: 'button', jump: 'button' });
    poller.onFrame(frames);
    poller.poll();
    poller.setMode('edit');
    current = withTrigger(0, true, 1);
    poller.poll(20);
    poller.setMode('play');
    poller.setMapping({ throttle: 'lt', jump: 'a' }, { throttle: 'axis', jump: 'button' });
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
    poller.setMapping({ move: 'leftStick', jump: 'a' }, { move: 'stick', jump: 'button' });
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
    poller.setMapping({ throttle: 'lt' }, { throttle: 'axis' });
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
    poller.setMapping({ move: 'leftStick', jump: 'a' }, { move: 'stick', jump: 'button' });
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
    poller.setMapping({ jump: 'a' }, { jump: 'button' });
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
