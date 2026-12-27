import { EventEmitter } from 'node:events';

import { afterEach, expect, it, vi } from 'vitest';

import { isAssetRequest, waitForAssetQuiet } from '../src/qa-game-load.js';

afterEach(() => vi.useRealTimers());

const request = (path: string, headers: Record<string, string> = {}) => ({
  url: () => `https://app.test${path}`,
  headers: () => headers,
});
const music = '/api/v1/artifacts/bytes/g_1/b_1/assets/music.mp3';
const atlas = '/api/v1/artifacts/bytes/g_1/b_1/assets/atlas.webp';

it('tells game files from the app and API requests around them', () => {
  for (const path of [music, '/g/g_1/b_1/index.js', `/a/${'a'.repeat(64)}.webp`])
    expect(isAssetRequest(`https://x.test${path}`)).toBe(true);
  for (const path of ['/g/g_1?test=1', '/api/v1/games/g_1/saves/lease/heartbeat', '/api/v1/games'])
    expect(isAssetRequest(`https://x.test${path}`)).toBe(false);
});

// #4409: streamed music and the lease heartbeat kept the page from networkidle long after its files had arrived.
it('settles one second after the game is ready and its files are in, ignoring ranged reads and API calls', async () => {
  vi.useFakeTimers();
  const page = new EventEmitter();
  let ready!: () => void;
  let settled = false;
  void waitForAssetQuiet(page as never, new Promise<void>((done) => (ready = done))).then(() => (settled = true));
  const download = request(atlas);
  page.emit('request', download); // begun before the game is ready
  page.emit('request', request('/api/v1/games/g_1/saves/lease/heartbeat'));
  page.emit('request', request(music, { range: 'bytes=0-' })); // a stream that never ends
  ready();
  await vi.advanceTimersByTimeAsync(2_000);
  expect(settled).toBe(false); // the atlas is still downloading
  page.emit('requestfinished', download);
  await vi.advanceTimersByTimeAsync(600);
  page.emit('request', request(music, { range: 'bytes=65536-' }));
  await vi.advanceTimersByTimeAsync(399);
  expect(settled).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(settled).toBe(true);
  expect(page.listenerCount('request') + page.listenerCount('requestfinished')).toBe(0);
});

it('gives up at the timeout while game files keep coming, and fails with the game', async () => {
  vi.useFakeTimers();
  const page = new EventEmitter();
  const failed = expect(waitForAssetQuiet(page as never, Promise.resolve(), 1_000, 30_000)).rejects.toThrow(
    'game files did not settle',
  );
  for (let at = 0; at < 30_000; at += 500) {
    const file = request(atlas);
    page.emit('request', file);
    page.emit('requestfailed', file);
    await vi.advanceTimersByTimeAsync(500);
  }
  await failed;
  expect(page.listenerCount('requestfailed')).toBe(0);
  await expect(waitForAssetQuiet(page as never, Promise.reject(new Error('no bridge')))).rejects.toThrow('no bridge');
  expect(page.listenerCount('request')).toBe(0);
});
