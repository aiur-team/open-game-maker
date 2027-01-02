import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { watchQuiet } from '../src/look/parity-quiet.js';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const asked = (frame = 'app') => ({ isNavigationRequest: () => false, frame: () => frame });

it('waits for the last open request of the frames that are there, and half a second more', async () => {
  const page = new EventEmitter();
  const quiet = watchQuiet(page as never);
  const [first, second, third] = [asked(), asked(), asked('game')];
  page.emit('request', first);
  page.emit('request', second);
  page.emit('request', third);
  page.emit('framedetached', 'game');
  const settled = vi.fn();
  void quiet(10_000).then(settled);
  page.emit('requestfailed', first);
  await vi.advanceTimersByTimeAsync(3_000);
  expect(settled).not.toHaveBeenCalled();
  page.emit('requestfinished', second);
  await vi.advanceTimersByTimeAsync(400);
  expect(settled).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(200);
  expect(settled).toHaveBeenCalledOnce();
});

it('gives up on a request that never ends', async () => {
  const page = new EventEmitter();
  const quiet = watchQuiet(page as never);
  page.emit('request', asked());
  const failed = expect(quiet(1_000)).rejects.toThrow('still loads something after 1000 ms');
  await vi.advanceTimersByTimeAsync(1_100);
  await failed;
});
