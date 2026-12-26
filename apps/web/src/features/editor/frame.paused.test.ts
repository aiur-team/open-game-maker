import { afterEach, expect, it, vi } from 'vitest';

import type { DesignDoc } from '@ogm/contracts/browser';

import { mountGameFrame } from './frame';

afterEach(() => document.body.replaceChildren());

it('tells listeners of each pause and resume it sends the game, until they unsubscribe', () => {
  const frame = {
    bridge: { dropped: 0 },
    on: vi.fn(() => vi.fn()),
    setMode: vi.fn(),
    setSettings: vi.fn(),
    send: vi.fn(),
    dispose: vi.fn(),
  };
  const controller = mountGameFrame({
    container: document.createElement('div'),
    gamesOrigin: 'http://127.0.0.1:10001',
    gameId: 'game',
    buildId: 'build',
    mode: 'play',
    design: { rev: 0, doc: {} as DesignDoc },
    create: () => frame,
  });
  const heard: boolean[] = [];
  const stop = controller.onPaused!((paused) => heard.push(paused));
  controller.pause();
  controller.resume();
  const release = controller.holdPause!();
  release(true);
  stop();
  controller.pause();
  expect(heard).toEqual([true, false, true, false]);
  expect(frame.send).toHaveBeenCalledWith('lifecycle.pause', {});
  controller.dispose();
});
