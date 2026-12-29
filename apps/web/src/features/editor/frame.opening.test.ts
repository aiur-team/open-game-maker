import type { GameFrameOptions } from '@gm/host';
import type { DesignDoc } from '@ogm/contracts/browser';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { mountGameFrame } from './frame';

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

it('shows what the app has received until the game reports its own load', () => {
  const { controller, options } = mount();
  options.onAssetProgress?.(0.64);
  expect(controller.state().opening).toBe(0.64);
  // The app's copy of the runtime can still arrive after the frame loaded its own.
  options.onAssetProgress?.(0.3);
  options.onLoad?.(progress(1));
  options.onAssetProgress?.(1);
  expect(controller.state().opening).toBe(0.64);
  controller.dispose();
});
