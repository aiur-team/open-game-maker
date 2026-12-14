import { describe, expect, it, vi } from 'vitest';
import { createKeypad } from './keypad.js';

const frame = (actions: Record<string, boolean | number>, playerIndex = 0) => ({
  playerIndex,
  tick: 1,
  source: 'keyboard' as const,
  actions,
});
describe('libretro keypad', () => {
  it('sends edges once, ignores other seats and releases held buttons', () => {
    const send = vi.fn();
    const keypad = createKeypad(send);
    keypad.accept(frame({ a: true, left: true }));
    keypad.accept(frame({ a: true, left: true }));
    keypad.accept(frame({ b: true }, 1));
    keypad.accept(frame({ a: false, left: true }));
    keypad.release();
    expect(send.mock.calls).toEqual([
      [0, 6, 1],
      [0, 8, 1],
      [0, 8, 0],
      [0, 6, 0],
    ]);
  });
  it('maps a host d-pad stick and releases it inside the deadzone', () => {
    const send = vi.fn();
    const keypad = createKeypad(send);
    keypad.accept({ ...frame({}), actions: { move: { x: -1, y: 1 } } });
    keypad.accept({ ...frame({}), actions: { move: { x: -0.2, y: 0.2 } } });
    expect(send.mock.calls).toEqual([
      [0, 5, 1],
      [0, 6, 1],
      [0, 5, 0],
      [0, 6, 0],
    ]);
  });
  it('reads the floating stick as eight equal 45-degree D-pad sectors', () => {
    // A thumb rarely reaches the rim or lands on an exact diagonal; a partial
    // push still has to walk diagonally, and a near-cardinal push must not.
    const send = vi.fn();
    const keypad = createKeypad(send);
    const move = (x: number, y: number) => keypad.accept({ ...frame({}), actions: { move: { x, y } } });
    move(0.42, 0.42);
    expect(send.mock.calls).toEqual([
      [0, 5, 1],
      [0, 7, 1],
    ]);
    send.mockClear();
    move(0.9, 0.45);
    expect(send.mock.calls).toEqual([]);
    move(0.95, 0.3);
    expect(send.mock.calls).toEqual([[0, 5, 0]]);
    send.mockClear();
    move(0.25, 0);
    expect(send.mock.calls).toEqual([[0, 7, 0]]);
  });
  it('releases on cancellation and applies a button threshold', () => {
    const send = vi.fn();
    const keypad = createKeypad(send);
    keypad.accept(frame({ r: 0.5 }));
    keypad.accept(frame({ r: 0.6 }));
    keypad.accept({ ...frame({}), cancelPending: true });
    expect(send.mock.calls).toEqual([
      [0, 11, 1],
      [0, 11, 0],
    ]);
  });
});
