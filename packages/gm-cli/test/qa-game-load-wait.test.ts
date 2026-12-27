import { EventEmitter } from 'node:events';

import { afterEach, expect, it, vi } from 'vitest';

import { isAssetRequest, waitForAssetQuiet } from '../src/qa-game-load.js';

afterEach(() => vi.useRealTimers());

const request = (path: string) => ({ url: () => `https://app.test${path}` });
const asset = '/api/v1/artifacts/bytes/g_1/b_1/assets/music.mp3';

it('tells game files from the app and API requests around them', () => {
  for (const path of [asset, '/g/g_1/b_1/index.js', `/a/${'a'.repeat(64)}.webp`])
    expect(isAssetRequest(`https://x.test${path}`)).toBe(true);
  for (const path of ['/g/g_1?test=1', '/api/v1/games/g_1/saves/lease/heartbeat', '/api/v1/games'])
    expect(isAssetRequest(`https://x.test${path}`)).toBe(false);
});

// #4409: a game whose music stream or lease heartbeat stays open never reached networkidle; its files had long settled.
it('settles one second after the last game file request, ignoring requests that never finish', async () => {
  vi.useFakeTimers();
  const page = new EventEmitter();
  let settled = false;
  void waitForAssetQuiet(page as never).then(() => (settled = true));
  page.emit('request', request('/api/v1/games/g_1/saves/lease/heartbeat'));
  await vi.advanceTimersByTimeAsync(600);
  page.emit('request', request(asset));
  await vi.advanceTimersByTimeAsync(900);
  expect(settled).toBe(false);
  page.emit('requestfinished', request(asset));
  await vi.advanceTimersByTimeAsync(999);
  expect(settled).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(settled).toBe(true);
  expect(page.listenerCount('request')).toBe(0);
});

it('gives up at the timeout while game files keep coming', async () => {
  vi.useFakeTimers();
  const page = new EventEmitter();
  const failed = expect(waitForAssetQuiet(page as never, 1_000, 30_000)).rejects.toThrow('game files did not settle');
  for (let at = 0; at < 30_000; at += 500) {
    page.emit('request', request(asset));
    await vi.advanceTimersByTimeAsync(500);
  }
  await failed;
  expect(page.listenerCount('requestfinished')).toBe(0);
});
