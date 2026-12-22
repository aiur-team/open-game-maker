import type { GameFrameOptions } from '@gm/host';
import type { DesignDoc } from '@ogm/contracts/browser';
import type { GameManifest } from '@ogm/contracts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { mountGameFrame } from './frame';

const manifest = { id: 'game', inputs: { actions: {} } } as unknown as GameManifest;
const arriving = { runtime: true, loaded: 0, total: 0 };
const progress = (loaded: number) =>
  ({ t: 'load.progress', payload: { phase: 'boot', loaded, total: 100, cachedBytes: 0 } }) as const;

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function mount() {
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
  return { controller, options };
}

// At 480 kbit/s House of Loki's cartridge takes over 20 s: the app gave up and threw away what had arrived (#3357).
it.each([
  ['a load the game reports itself', 'load-stalled', (options: GameFrameOptions) => options.onLoad?.(progress(3))],
  [
    'a game that is ready but reports no load',
    'first-frame-stalled',
    (options: GameFrameOptions) => options.onReady?.(manifest, []),
  ],
])('counts the twenty seconds from the last byte in %s', (_name, errorCode, start) => {
  const { controller, options } = mount();
  start(options);
  for (let elapsed = 0; elapsed < 120; elapsed += 15) {
    vi.advanceTimersByTime(15_000);
    options.onOpening?.(arriving);
  }
  vi.advanceTimersByTime(19_999);
  expect(controller.state().bridgeState).not.toBe('error');
  vi.advanceTimersByTime(1);
  expect(controller.state()).toMatchObject({ bridgeState: 'error', errorCode });
  controller.dispose();
});

it('shows what the app has received until the game reports its own load', () => {
  const { controller, options } = mount();
  options.onOpening?.({ runtime: false, loaded: 0, total: 0 });
  expect(controller.state().opening).toEqual({ runtime: false, loaded: 0, total: 0 });
  options.onOpening?.({ runtime: true, loaded: 400, total: 1_000 });
  options.onLoad?.(progress(1));
  options.onOpening?.({ runtime: true, loaded: 1_000, total: 1_000 });
  expect(controller.state().opening).toEqual({ runtime: true, loaded: 400, total: 1_000 });
  controller.dispose();
});
