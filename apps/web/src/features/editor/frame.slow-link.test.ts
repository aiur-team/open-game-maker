import type { GameFrameOptions } from '@gm/host';
import type { DesignDoc } from '@ogm/contracts/browser';
import type { GameManifest } from '@ogm/contracts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { mountGameFrame } from './frame';
import { FIRST_FRAME_SILENCE_MS, LOAD_SILENCE_MS } from './load-watchdog';

const manifest = { id: 'game', inputs: { actions: {} } } as unknown as GameManifest;

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

// At 480 kbit/s House of Loki's cartridge takes over 20 s: the app gave up twice and threw away what had arrived (#3767).
it.each<[string, string, number, (options: GameFrameOptions) => void]>([
  [
    'after a load report',
    'load-stalled',
    LOAD_SILENCE_MS,
    (options) =>
      options.onLoad?.({ t: 'load.progress', payload: { phase: 'boot', loaded: 3, total: 100, cachedBytes: 0 } }),
  ],
  [
    'in a game that reports no load',
    'first-frame-stalled',
    FIRST_FRAME_SILENCE_MS,
    (options) => options.onReady?.(manifest, []),
  ],
  [
    'after the load, before the first picture',
    'first-frame-stalled',
    FIRST_FRAME_SILENCE_MS,
    (options) => {
      options.onReady?.(manifest, []);
      const counts = { fetchedBytes: 1, cachedBytes: 0, fetchedFiles: 1, cachedFiles: 0 };
      options.onLoad?.({ t: 'load.done', payload: { ms: 1, ...counts, persisted: false } });
    },
  ],
])('counts the limit from the last byte %s', (_name, errorCode, limit, start) => {
  let options!: GameFrameOptions;
  const controller = mountGameFrame({
    container: document.createElement('div'),
    gamesOrigin: 'http://127.0.0.1:10001',
    gameId: 'game',
    buildId: 'build',
    mode: 'play',
    design: { rev: 0, doc: {} as DesignDoc },
    create: (given) => {
      options = given;
      return {
        bridge: { dropped: 0 },
        on: () => vi.fn(),
        setMode: vi.fn(),
        setSettings: vi.fn(),
        send: vi.fn(),
        dispose: vi.fn(),
      };
    },
  });
  start(options);
  for (let elapsed = 0; elapsed < 3 * limit; elapsed += limit - 1_000) {
    vi.advanceTimersByTime(limit - 1_000);
    options.onAssetProgress?.(0.5);
  }
  vi.advanceTimersByTime(limit - 1);
  expect(controller.state().bridgeState).not.toBe('error');
  vi.advanceTimersByTime(1);
  expect(controller.state()).toMatchObject({ bridgeState: 'error', errorCode });
  controller.dispose();
});
