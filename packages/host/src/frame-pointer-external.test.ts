import { afterEach, expect, it, onTestFinished, vi } from 'vitest';

import { phoneFrame } from './frame-controls.fixture.js';

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it('switches between external bindings and continuous pointer controls without leaking held input', () => {
  let held = 5;
  const axes = [0, 0, 0, 0];
  vi.stubGlobal('navigator', {
    ...navigator,
    getGamepads: () => [
      {
        id: 'test-pad',
        index: 0,
        connected: true,
        mapping: 'standard',
        timestamp: 0,
        axes,
        buttons: Array.from({ length: 17 }, (_, index) => ({
          get pressed() {
            return index === held;
          },
          get value() {
            return Number(index === held);
          },
          get touched() {
            return index === held;
          },
        })),
      },
    ],
  });
  const { frame, game } = phoneFrame();
  onTestFinished(() => frame.dispose());
  const frames = vi.fn();
  frame.gamepads.onFrame(frames);
  game('ready', {
    manifest: {
      inputs: {
        actions: {
          fire: 'button',
          throttle: 'axis',
          cursor: 'stick',
          click: 'button',
          context: 'button',
          grab: 'button',
          zoom: 'axis',
        },
        externalGamepadMappings: { gameplay: { fire: 'rb', throttle: 'leftStickX' } },
        controls: {
          gameplay: { layout: 'tap', buttons: [] },
          pointer: {
            layout: 'tap',
            kind: 'pointer',
            buttons: [],
            pointer: { position: 'cursor', primary: 'click', secondary: 'context', drag: 'grab', zoom: 'zoom' },
          },
        },
      },
    },
    marks: [],
    firstFrameSignal: true,
  });
  game('load.frame', {});
  frame.gamepads.poll(10);
  expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { fire: true, throttle: 0 } }));

  game('host.controls', { layout: 'pointer' });
  held = -1;
  frame.gamepads.poll(20);
  axes[0] = 0.7;
  frames.mockClear();
  frame.gamepads.poll(30);
  frame.gamepads.poll(40);
  expect(frames).toHaveBeenCalledTimes(2);
  expect(frames).toHaveBeenLastCalledWith(
    expect.objectContaining({
      actions: { cursor: { x: 0.7, y: 0 }, click: false, context: false, grab: false, zoom: 0 },
    }),
  );

  game('host.controls', { layout: 'gameplay' });
  frame.gamepads.poll(50);
  expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { fire: false, throttle: 0 } }));
  axes[0] = 0;
  frame.gamepads.poll(60);
  axes[0] = 0.6;
  frame.gamepads.poll(70);
  expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { fire: false, throttle: 0.6 } }));
  frames.mockClear();
  frame.gamepads.poll(80);
  expect(frames).not.toHaveBeenCalled();
});
