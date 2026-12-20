import { expect, it } from 'vitest';

import { ASK_AGAIN_AFTER_MS, InputWait } from './input-wait.js';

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
