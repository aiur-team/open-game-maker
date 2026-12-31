import { afterEach, expect, it, vi } from 'vitest';
import { serveAssetPort } from './asset-broker.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

// The app's load watchdog restarts a frame after a minute without progress; the broker must not fail the file first.
it('keeps a stream idle for 55 s and gives it up after a minute', async () => {
  vi.useFakeTimers();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(new ReadableStream({ start() {} }))),
  );
  const port = {
    onmessage: null as ((event: MessageEvent) => void) | null,
    postMessage: vi.fn(),
    start: vi.fn(),
    close: vi.fn(),
  };
  const stop = serveAssetPort(port as unknown as MessagePort, 'game', 'build');
  port.onmessage!({ data: { id: 'one', path: 'data.bin' } } as MessageEvent);
  const failed = () => port.postMessage.mock.calls.some(([message]) => message.status === 503);
  await vi.advanceTimersByTimeAsync(55_000);
  expect(failed()).toBe(false);
  await vi.advanceTimersByTimeAsync(6_000);
  expect(failed()).toBe(true);
  stop();
});
