import { afterEach, expect, it, onTestFinished, vi } from 'vitest';

import { HostBridge } from './bridge.js';
import { createGameFrame, type GameFrameOptions } from './frame.js';

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

function externalFrame(axes: number[], pressed: number[], inputMapping?: GameFrameOptions['inputMapping']) {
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
    ...(inputMapping ? { inputMapping } : {}),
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
    gamepad: { fire: 'leftStick', aim: 'south', pitch: 'dpad', yaw: 'rightStick' },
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
    expect.objectContaining({ actions: { fire: true, aim: { x: 0, y: -1 }, pitch: -0.7, yaw: 0.4, toString: true } }),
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
