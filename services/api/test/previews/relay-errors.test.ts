import { afterEach, expect, it, vi } from 'vitest';

import type { AppDeps } from '../../src/app/types.js';
import { startPreviewRelay } from '../../src/previews/relay.js';

afterEach(() => vi.useRealTimers());

it('logs the relay scan error message', async () => {
  vi.useFakeTimers();
  const log = vi.fn();
  const deps = {
    db: {
      select: () => {
        throw new TypeError('scan detail');
      },
    },
    log,
  } as unknown as AppDeps;
  startPreviewRelay(deps, async () => false);
  await vi.waitFor(() =>
    expect(log).toHaveBeenCalledWith({ event: 'preview_relay_scan_failed', reason: 'scan detail' }),
  );
});

it('logs the slowest completed scan and skipped ticks once per minute', async () => {
  vi.useFakeTimers();
  const log = vi.fn();
  let finishScan!: () => void;
  const slowScan = new Promise<never[]>((resolve) => {
    finishScan = () => resolve([]);
  });
  const from = vi.fn().mockResolvedValue([]).mockResolvedValueOnce([]).mockResolvedValueOnce([]);
  from.mockImplementationOnce(() => slowScan);
  const deps = { db: { select: () => ({ from }) }, log } as unknown as AppDeps;

  startPreviewRelay(deps, async () => false);
  await vi.advanceTimersByTimeAsync(0);
  expect(log).toHaveBeenCalledExactlyOnceWith({
    event: 'preview_relay_scan',
    scanMs: 0,
    maxScanMs: 0,
    completedScans: 1,
    skippedScans: 0,
    directoriesVisited: 0,
    worktreesFound: 0,
    repositoryGrants: 0,
  });

  await vi.advanceTimersByTimeAsync(5_000);
  finishScan();
  await vi.advanceTimersByTimeAsync(53_000);
  expect(log).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(2_000);
  expect(log).toHaveBeenCalledTimes(2);
  expect(log).toHaveBeenLastCalledWith(
    expect.objectContaining({
      event: 'preview_relay_scan',
      scanMs: 0,
      maxScanMs: 3_000,
      completedScans: 29,
      skippedScans: 1,
    }),
  );
});
