import { expect, it } from 'vitest';

import {
  ASK_AGAIN_AFTER_MS,
  describeWaiting,
  formatWaitingLabel,
  InputWait,
  WAIT_LABEL_AFTER_MS,
  WAIT_RING_AFTER_MS,
} from './input-wait.js';

it('counts a wait once and asks for the input again only when it is overdue', () => {
  const wait = new InputWait();
  expect(wait.blocked(1_000)).toBe(false);
  expect(wait.blocked(1_000 + ASK_AGAIN_AFTER_MS)).toBe(true);
  expect(wait.waits).toBe(1);
  wait.stepped();
  expect(wait.since).toBeUndefined();
  expect(wait.blocked(9_000)).toBe(false);
  expect(wait.waits).toBe(2);
});

it('tracks waiting seats in ascending order without mutating stall counts on offline holds', () => {
  const wait = new InputWait();
  expect(wait.snapshot(1_000)).toBeNull();

  expect(wait.holding(1_000, [2, 1, 2])).toBe(false);
  expect(wait.waits).toBe(0);
  expect(wait.since).toBeUndefined();
  expect(wait.snapshot(1_300)).toEqual({ seats: [1, 2], waitingMs: 300, sinceMs: 1_000 });

  expect(wait.blocked(1_400, [2])).toBe(false);
  expect(wait.waits).toBe(1);
  expect(wait.since).toBe(1_400);
  expect(wait.snapshot(2_000)).toEqual({ seats: [2], waitingMs: 1_000, sinceMs: 1_000 });

  expect(wait.clear()).toBe(true);
  expect(wait.snapshot(2_100)).toBeNull();
});

it('shows nothing under 0.3 s, a ring at 0.3 s, and player names at 1 s', () => {
  const seats = [
    { seat: 0, name: 'Alice' },
    { seat: 1, name: 'Bob' },
    { seat: 2, name: 'Carol' },
    { seat: 3, name: '   ' },
  ];

  expect(WAIT_RING_AFTER_MS).toBe(300);
  expect(WAIT_LABEL_AFTER_MS).toBe(1_000);
  expect(describeWaiting(null, seats)).toEqual({ ring: false, label: null });
  expect(describeWaiting({ seats: [1], waitingMs: 290, sinceMs: 1_000 }, seats)).toEqual({ ring: false, label: null });
  expect(describeWaiting({ seats: [1], waitingMs: 300, sinceMs: 1_000 }, seats)).toEqual({ ring: true, label: null });
  expect(describeWaiting({ seats: [1], waitingMs: 999, sinceMs: 1_000 }, seats)).toEqual({ ring: true, label: null });
  expect(describeWaiting({ seats: [1], waitingMs: 1_000, sinceMs: 1_000 }, seats)).toEqual({
    ring: true,
    label: 'Waiting for Bob',
  });
  expect(describeWaiting({ seats: [1, 2], waitingMs: 1_000, sinceMs: 1_000 }, seats)).toEqual({
    ring: true,
    label: 'Waiting for Bob and Carol',
  });
  expect(formatWaitingLabel([1, 2, 3], seats)).toBe('Waiting for Bob, Carol and Player 4');
});

it('hears the waited-for seats only when they change, and an empty list when the wait ends or a match restarts', () => {
  const heard: (readonly number[])[] = [];
  const wait = new InputWait((seats) => heard.push(seats));
  wait.blocked(1_000, [2, 1]);
  wait.blocked(1_016, [1, 2]);
  wait.blocked(1_033, [2]);
  wait.stepped();
  wait.stepped();
  wait.holding(2_000, [3]);
  wait.reset();
  expect(heard).toEqual([[1, 2], [2], [], [3], []]);
  expect(wait.waits).toBe(0);
});
