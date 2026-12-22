import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import * as assetNavigate from './asset-navigate.js';
import { createGameFrame, type GameFrame } from './frame.js';

let frame: GameFrame;
let bytesArrive: () => void;
const onAssetProgress = vi.fn();
const onError = vi.fn();
const gaveUp = expect.objectContaining({ code: 'ready-timeout' });

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(assetNavigate, 'navigateAssetFrame').mockImplementation((_frame, { onProgress }) => {
    bytesArrive = () => onProgress?.({ runtime: 1, code: 0.5 });
    return { connected: new Promise(() => undefined), dispose: vi.fn() };
  });
  const container = document.createElement('div');
  document.body.append(container);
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
    onAssetProgress,
    onError,
  });
});
afterEach(() => {
  frame.dispose();
  vi.resetAllMocks();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const pageArrives = (source: MessageEventSource | null = frame.iframe.contentWindow, origin = 'null') =>
  window.dispatchEvent(new MessageEvent('message', { data: { type: 'ogm.frame.page' }, origin, source }));

it('gives up after thirty seconds when the frame page never arrives', async () => {
  // Only this frame can say so: another window with the same message changes nothing.
  pageArrives(window);
  pageArrives(frame.iframe.contentWindow, 'https://games.test');
  await vi.advanceTimersByTimeAsync(29_999);
  expect(onError).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(onError).toHaveBeenCalledWith(gaveUp);
});

// The browser downloads the runtime out of sight: 902 KB took 36 s at 200 kbit/s, and no game ever opened (#3767).
it('gives a runtime that nobody can watch ninety seconds, then gives up', async () => {
  await vi.advanceTimersByTimeAsync(2_000);
  pageArrives();
  await vi.advanceTimersByTimeAsync(89_999);
  expect(onError).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(onError).toHaveBeenCalledWith(gaveUp);
});

it('tells the app about every sign of life and gives up thirty seconds after the last one', async () => {
  pageArrives();
  for (let seconds = 0; seconds < 100; seconds += 20) {
    await vi.advanceTimersByTimeAsync(20_000);
    bytesArrive();
  }
  expect(onAssetProgress.mock.calls).toEqual(Array(5).fill([{ runtime: 1, code: 0.5 }]));
  await vi.advanceTimersByTimeAsync(29_999);
  expect(onError).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(onError).toHaveBeenCalledWith(gaveUp);
});
