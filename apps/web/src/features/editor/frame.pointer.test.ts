import { afterEach, expect, it, vi } from 'vitest';

import type { DesignDoc } from '@ogm/contracts/browser';

import { mountGameFrame } from './frame';

afterEach(() => document.body.replaceChildren());

it('hands keyboard focus to the active host pointer surface before trying the iframe', () => {
  const focusPointer = vi.fn().mockReturnValueOnce(true).mockReturnValue(false);
  const iframe = document.createElement('iframe');
  const focus = vi.spyOn(iframe, 'focus');
  const controller = mountGameFrame({
    container: document.createElement('div'),
    gamesOrigin: 'http://127.0.0.1:10001',
    gameId: 'game',
    buildId: 'build',
    mode: 'play',
    design: { rev: 1, doc: {} as DesignDoc },
    create: () => ({
      iframe,
      overlay: { focusPointer },
      bridge: { dropped: 0 },
      on: vi.fn(() => vi.fn()),
      setMode: vi.fn(),
      setSettings: vi.fn(),
      send: vi.fn(),
      dispose: vi.fn(),
    }),
  });
  try {
    controller.focusGame!();
    expect(focusPointer).toHaveBeenCalledTimes(1);
    expect(focus).not.toHaveBeenCalled();
    controller.focusGame!();
    expect(focus).toHaveBeenCalledTimes(1);
  } finally {
    controller.dispose();
  }
});

it('forwards the host pointer pause request to the game screen', () => {
  const onPauseRequest = vi.fn();
  let requestPause: (() => void) | undefined;
  const controller = mountGameFrame({
    container: document.createElement('div'),
    gamesOrigin: 'http://127.0.0.1:10001',
    gameId: 'game',
    buildId: 'build',
    mode: 'play',
    design: { rev: 1, doc: {} as DesignDoc },
    onPauseRequest,
    create: (options) => {
      requestPause = options.onPointerPauseRequest;
      return {
        bridge: { dropped: 0 },
        on: vi.fn(() => vi.fn()),
        setMode: vi.fn(),
        setSettings: vi.fn(),
        send: vi.fn(),
        dispose: vi.fn(),
      };
    },
  });
  try {
    expect(requestPause).toBeTypeOf('function');
    requestPause?.();
    expect(onPauseRequest).toHaveBeenCalledOnce();
  } finally {
    controller.dispose();
  }
});
