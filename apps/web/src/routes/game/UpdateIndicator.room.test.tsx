import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { ApiError } from '../../lib/api/client';
import { UpdateIndicator, type PublishedApi } from './UpdateIndicator';

const currentBuild = 'b_01BX5ZZKBKACTAV9WEVGEMMVRZ';
const nextBuild = 'b_01BX5ZZKBKACTAV9WEVGEMMVS0';
const release = (buildId: string) => ({ id: `release-${buildId}`, gameId: 'game', buildId });

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/* #4303: a room keeps its own build until it ends, so the page offers no update while in one. */
it('offers no update without an update to make, yet still reports the new release', async () => {
  vi.useFakeTimers();
  const api = vi
    .fn<PublishedApi>()
    .mockResolvedValueOnce({ available: true, modified: true, etag: '"a"', value: release(currentBuild) })
    .mockResolvedValueOnce({ available: true, modified: true, etag: '"b"', value: release(nextBuild) });
  const onPublishedRelease = vi.fn();
  const props = { api, currentBuildId: currentBuild, gameId: 'game', onPublishedRelease };
  const view = render(<UpdateIndicator {...props} />);
  await act(async () => {
    await Promise.resolve();
    vi.advanceTimersByTime(60_000);
    await Promise.resolve();
  });
  expect(onPublishedRelease).toHaveBeenLastCalledWith(release(nextBuild));
  expect(screen.queryByRole('button', { name: 'Update available' })).not.toBeInTheDocument();
  view.rerender(<UpdateIndicator {...props} onUpdate={vi.fn()} />);
  expect(screen.getByRole('button', { name: 'Update available' })).toBeVisible();
});

it('says nothing about an update check that is refused because the sign-in ended', async () => {
  const api = vi
    .fn<PublishedApi>()
    .mockRejectedValueOnce(new ApiError(401, undefined))
    .mockRejectedValueOnce(new ApiError(500, undefined));
  const onError = vi.fn();
  render(<UpdateIndicator api={api} currentBuildId={currentBuild} gameId="game" onError={onError} />);
  await act(async () => {});
  expect(api).toHaveBeenCalledOnce();
  expect(onError).not.toHaveBeenCalled();
  act(() => void document.dispatchEvent(new Event('visibilitychange')));
  await vi.waitFor(() => expect(onError).toHaveBeenCalledOnce());
});
