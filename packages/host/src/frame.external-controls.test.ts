import { afterEach, expect, it, onTestFinished, vi } from 'vitest';

import { HostBridge } from './bridge.js';
import { createGameFrame, type GameFrameOptions } from './frame.js';
import { profileById } from './input-profile.js';

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

function externalFrame(
  axes: number[],
  pressed: number[],
  options: Partial<Pick<GameFrameOptions, 'capabilities' | 'inputMapping' | 'inputProfile' | 'onSystemButton'>> = {},
) {
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.stubGlobal('navigator', {
    ...navigator,
    getGamepads: () => [
      {
        id: 'test-pad',
        index: 3,
        connected: true,
        mapping: 'standard',
        timestamp: 0,
        axes,
        buttons: Array.from({ length: 17 }, (_, index) => ({
          pressed: pressed.includes(index),
          touched: false,
          value: Number(pressed.includes(index)),
        })),
      },
    ],
  });
  const container = document.createElement('div');
  document.body.append(container);
  const on = vi.spyOn(HostBridge.prototype, 'on');
  const frame = createGameFrame({
    container,
    gamesOrigin: 'https://games.test',
    appOrigin: 'https://app.test',
    gameId: 'external',
    buildId: 'b',
    build: 'published',
    mode: 'play',
    playerIndex: 0,
    capabilities: [],
    role: () => 'owner',
    ...options,
  });
  onTestFinished(() => frame.dispose());
  const ready = on.mock.calls.find(([type]) => type === 'ready')?.[1] as (payload: unknown) => void;
  on.mockRestore();
  const receive = (frame.bridge as unknown as { receive(message: unknown): void }).receive.bind(frame.bridge);
  const send = vi.spyOn(frame.bridge, 'send');
  return {
    frame,
    send,
    ready: (inputs: unknown) => ready({ protocol: 1, manifest: { inputs }, marks: [] }),
    setLayout: (layout: string) => receive({ v: 1, id: layout, t: 'host.controls', payload: { layout } }),
  };
}

it('ignores external controller overrides incompatible with the declared action kind', () => {
  const { frame, send, ready } = externalFrame([0.3, -0.7, 0.4, 0], [0, 1, 12], {
    inputMapping: { gamepad: { fire: 'faceDiamond', aim: 'faceDiamond', pitch: 'dpad', yaw: 'rightStick' } },
  });
  ready({
    actions: { fire: 'button', aim: 'stick', pitch: 'axis', yaw: 'axis', toString: 'button' },
    externalGamepadMappings: {
      gameplay: { fire: 'a', aim: 'dpad', pitch: 'leftStickY', yaw: 'rt', toString: 'b' },
    },
  });

  frame.gamepads.poll(10);

  expect(send).toHaveBeenLastCalledWith(
    'input.frame',
    expect.objectContaining({
      actions: { fire: true, aim: { x: Math.SQRT1_2, y: Math.SQRT1_2 }, pitch: -0.7, yaw: 0.4, toString: true },
    }),
  );
});

it('routes external Start to host pause, and a D-pad that no action has moves the mapped left stick', () => {
  const onSystemButton = vi.fn();
  const pressed = [9, 12, 0];
  const { frame, send, ready } = externalFrame([0.3, 0, 0, 0], pressed, {
    capabilities: ['host.pause', 'host.menuResume'],
    inputMapping: { gamepad: { jump: 'menu' } },
    inputProfile: profileById('miyoo-mini-flip')!,
    onSystemButton,
  });
  ready({
    actions: { move: 'stick', jump: 'button', start: 'button' },
    externalPauseAction: 'start',
    externalGamepadMappings: { gameplay: { move: 'leftStick', jump: 'a' } },
  });

  frame.gamepads.poll(10);
  frame.gamepads.poll(20);

  expect(onSystemButton).toHaveBeenCalledExactlyOnceWith('pause', { deviceIndex: 3, button: 'start' });
  expect(send).toHaveBeenLastCalledWith(
    'input.frame',
    expect.objectContaining({ actions: { move: { x: 0, y: -1 }, jump: true } }),
  );
  pressed[0] = 16;
  frame.gamepads.poll(30);
  expect(onSystemButton).toHaveBeenCalledTimes(2);
  expect(onSystemButton).toHaveBeenLastCalledWith('pause', { deviceIndex: 3, button: 'menu' });
});

it('keeps the D-pad out of a mapped left stick when another action has it', () => {
  const { frame, send, ready } = externalFrame([0.3, 0, 0, 0], [12]);
  ready({
    actions: { move: 'stick', dpadMove: 'stick' },
    externalGamepadMappings: { gameplay: { move: 'leftStick', dpadMove: 'dpad' } },
  });

  frame.gamepads.poll(10);

  expect(send).toHaveBeenLastCalledWith(
    'input.frame',
    expect.objectContaining({ actions: { move: { x: 0.3, y: 0 }, dpadMove: { x: 0, y: -1 } } }),
  );
});

it('forwards external Start through a named layout when the system callback only handles Back', () => {
  const onSystemButton = vi.fn();
  const { frame, send, ready } = externalFrame([], [8, 9], { onSystemButton });
  ready({
    actions: { go: 'button', start: 'button' },
    externalPauseAction: 'start',
    controls: {
      gameplay: { layout: 'tap', buttons: [{ action: 'go', icon: 'confirm', label: 'Go', behavior: 'tap' }] },
    },
  });

  frame.gamepads.poll(10);

  expect(onSystemButton).toHaveBeenCalledExactlyOnceWith('back', { deviceIndex: 3, button: 'select' });
  expect(send).toHaveBeenLastCalledWith(
    'input.frame',
    expect.objectContaining({ actions: { go: false, start: true } }),
  );
});

it('requires external stick neutral when a hidden layout separates scalar and vector mappings', () => {
  const axes = [0, 0.7, 0, 0];
  const { frame, send, ready, setLayout } = externalFrame(axes, [0]);
  ready({
    actions: { throttle: 'axis', aim: 'stick', start: 'button' },
    externalPauseAction: 'start',
    externalGamepadMappings: { gameplay: { throttle: 'leftStickX' }, menu: { aim: 'leftStick' } },
  });
  frame.gamepads.poll(10);
  setLayout('none');
  frame.gamepads.poll(20);
  setLayout('menu');
  frame.gamepads.poll(30);

  expect(send).toHaveBeenLastCalledWith(
    'input.frame',
    expect.objectContaining({ playerIndex: 0, actions: { aim: { x: 0, y: 0 }, start: false } }),
  );

  axes[1] = 0;
  frame.gamepads.poll(40);
  axes[1] = 0.7;
  frame.gamepads.poll(50);
  expect(send).toHaveBeenLastCalledWith(
    'input.frame',
    expect.objectContaining({ actions: { aim: { x: 0, y: 0.7 }, start: false } }),
  );
});
