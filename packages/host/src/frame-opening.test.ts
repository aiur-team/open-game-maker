import { afterEach, expect, it, vi } from 'vitest';

import * as assetNavigate from './asset-navigate.js';
import { createGameFrame, type GameFrame } from './frame.js';

let frame: GameFrame | undefined;
afterEach(() => {
  frame?.dispose();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('reports the frame page and then the runtime, and gives a slow runtime the time the navigation has', async () => {
  vi.useFakeTimers();
  let connected!: (value: boolean) => void;
  vi.spyOn(assetNavigate, 'navigateAssetFrame').mockReturnValue({
    connected: new Promise<boolean>((resolve) => (connected = resolve)),
    dispose: vi.fn(),
  });
  const container = document.createElement('div');
  document.body.append(container);
  const onOpening = vi.fn();
  const onError = vi.fn();
  frame = createGameFrame({
    container,
    gamesOrigin: 'https://games.test',
    appOrigin: 'https://app.test',
    gameId: 'g',
    buildId: 'b',
    authenticatedAssets: true,
    build: 'published',
    mode: 'play',
    playerIndex: 0,
    capabilities: [],
    role: () => 'player',
    readyTimeoutMs: 30_000,
    onOpening,
    onError,
  });
  const say = (source: MessageEventSource | null, origin = 'null') =>
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'ogm.frame.page' }, origin, source }));
  say(window);
  say(frame.iframe.contentWindow, 'https://games.test');
  expect(onOpening).not.toHaveBeenCalled();
  say(frame.iframe.contentWindow);
  expect(onOpening).toHaveBeenLastCalledWith({ runtime: false, loaded: 0, total: 0 });
  // The browser downloads the runtime out of sight; at 200 kbit/s it needs over 30 s without compression.
  await vi.advanceTimersByTimeAsync(119_000);
  expect(onError).not.toHaveBeenCalled();
  connected(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(onOpening).toHaveBeenLastCalledWith({ runtime: true, loaded: 0, total: 0 });
  await vi.advanceTimersByTimeAsync(1_000);
  expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code: 'ready-timeout' }));
});
