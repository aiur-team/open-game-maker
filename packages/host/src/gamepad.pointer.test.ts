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
    buttons: Array.from({ length: 17 }, (_, button) => ({
      pressed: (buttons[button] ?? 0) > 0.5,
      touched: (buttons[button] ?? 0) > 0,
      value: buttons[button] ?? 0,
    })),
    vibrationActuator: null,
  } as unknown as Gamepad;
}

describe('pointer gamepad', () => {
  it('claims on stick motion, sends every sample, and cancels on disconnect', () => {
    let current: Gamepad | null = pad(0, [], [0.8, 0, 0, 0]);
    const frames = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => [current], now: () => 1 });
    poller.setMapping({ cursor: 'leftStick' }, { cursor: 'stick' }, false, false, true);
    poller.onFrame(frames);
    poller.poll(10);
    poller.poll(20);
    expect(frames).toHaveBeenCalledTimes(2);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { cursor: { x: 0.8, y: 0 } } }));
    current = null;
    poller.poll(30);
    expect(frames).toHaveBeenLastCalledWith(
      expect.objectContaining({ cancelPending: true, actions: { cursor: { x: 0, y: 0 } } }),
    );
  });

  it('rearms pointer zoom independently for each shoulder after a layout change', () => {
    const shoulders = (left: number, right: number) => pad(0, [0, 0, 0, 0, left, right]);
    let current = shoulders(1, 1);
    const frames = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => [current], now: () => 1 });
    poller.setMapping({ zoom: 'shoulders' }, { zoom: 'axis' }, false, false, true);
    poller.onFrame(frames);
    poller.poll();

    poller.setMapping({ nextZoom: 'shoulders' }, { nextZoom: 'axis' }, true, false, true);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ cancelPending: true }));
    current = shoulders(1, 0);
    poller.poll(2);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { nextZoom: 0 } }));

    current = shoulders(1, 1);
    poller.poll(3);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { nextZoom: 1 } }));
  });
});
