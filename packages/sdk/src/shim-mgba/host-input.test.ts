import { expect, it, vi } from 'vitest';
import { createHostInput } from './host-input.js';

const frame = { playerIndex: 0, tick: 1, source: 'gamepad' as const, actions: { start: true, a: true } };
it('opens host pause once per START press and delivers START after menu resume', () => {
  const send = vi.fn();
  const pause = vi.fn();
  const input = createHostInput(send, pause);
  input.accept(frame);
  input.accept(frame);
  expect(pause).toHaveBeenCalledTimes(1);
  expect(send.mock.calls).toEqual([[0, 8, 1]]);
  input.pause();
  input.menuResume();
  for (let i = 0; i < 6; i++) input.accept({ ...frame, actions: {} });
  expect(send.mock.calls).toEqual([
    [0, 8, 1],
    [0, 8, 0],
    [0, 3, 1],
    [0, 3, 0],
  ]);
});
it('passes START directly on older and standalone hosts', () => {
  const send = vi.fn();
  const pause = vi.fn();
  const input = createHostInput(send, pause, false);
  input.accept(frame);
  input.accept({ ...frame, actions: {} });
  expect(pause).not.toHaveBeenCalled();
  expect(send.mock.calls).toEqual([
    [0, 3, 1],
    [0, 8, 1],
    [0, 3, 0],
    [0, 8, 0],
  ]);
});
it('delivers START after host menu resume even without an earlier START press', () => {
  const send = vi.fn();
  const input = createHostInput(send, vi.fn());
  input.pause();
  expect(send).not.toHaveBeenCalled();
  input.menuResume();
  expect(send).toHaveBeenCalledWith(0, 3, 1);
  input.dispose();
  expect(send).toHaveBeenLastCalledWith(0, 3, 0);
});

it('releases the menu-resume START pulse after six idle simulation steps', () => {
  const send = vi.fn();
  const input = createHostInput(send, vi.fn());
  input.menuResume();
  for (let i = 0; i < 5; i++) input.step();
  expect(send.mock.calls).toEqual([[0, 3, 1]]);
  input.step();
  expect(send.mock.calls).toEqual([
    [0, 3, 1],
    [0, 3, 0],
  ]);
});

it('counts a batch of input frames as one simulation step for the START pulse', () => {
  const send = vi.fn();
  const input = createHostInput(send, vi.fn());
  const neutral = { ...frame, actions: {} };
  input.menuResume();
  input.step(Array.from({ length: 8 }, () => neutral));
  expect(send.mock.calls).toEqual([[0, 3, 1]]);
  for (let i = 0; i < 5; i++) input.step();
  expect(send.mock.calls).toEqual([
    [0, 3, 1],
    [0, 3, 0],
  ]);
});
