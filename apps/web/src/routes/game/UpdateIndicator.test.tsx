import { act, cleanup, render, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { UpdateIndicator, type PublishedApi } from './UpdateIndicator';

const currentBuild = 'b_01BX5ZZKBKACTAV9WEVGEMMVRZ';
const nextBuild = 'b_01BX5ZZKBKACTAV9WEVGEMMVS0';
const release = (buildId: string) => ({ id: `release-${buildId}`, gameId: 'game', buildId });

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('UpdateIndicator', () => {
  it('does not repeat the seeded request during StrictMode effect replay', async () => {
    vi.useFakeTimers();
    const api = vi.fn<PublishedApi>().mockResolvedValue({ available: true, modified: false, etag: '"seed"' });
    const onPublishedRelease = vi.fn();
    const publishedRelease = { ...release(currentBuild), version: 'v14' };
    render(
      <StrictMode>
        <UpdateIndicator
          api={api}
          currentBuildId={currentBuild}
          gameId="game"
          initialResult={{
            available: true,
            modified: true,
            etag: '"seed"',
            value: publishedRelease,
          }}
          onPublishedRelease={onPublishedRelease}
          onUpdate={vi.fn()}
        />
      </StrictMode>,
    );
    expect(api).not.toHaveBeenCalled();
    expect(onPublishedRelease).toHaveBeenCalledExactlyOnceWith(publishedRelease);
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(api).toHaveBeenCalledTimes(1);
    expect(api).toHaveBeenCalledWith('game', '"seed"');
  });
  it('reuses the launch response once, then fetches again on a later mount', async () => {
    const api = vi.fn<PublishedApi>().mockResolvedValue({ available: false });
    const first = render(
      <UpdateIndicator
        api={api}
        currentBuildId={currentBuild}
        gameId="game"
        initialResult={{ available: false }}
        onUpdate={vi.fn()}
      />,
    );
    await act(async () => Promise.resolve());
    expect(api).not.toHaveBeenCalled();
    first.unmount();
    render(<UpdateIndicator api={api} currentBuildId={currentBuild} gameId="game" onUpdate={vi.fn()} />);
    await act(async () => Promise.resolve());
    expect(api).toHaveBeenCalledTimes(1);
  });
  it('keeps a matching ETag quiet, then shows one action for a changed release on visibility return', async () => {
    vi.useFakeTimers();
    const api = vi
      .fn<PublishedApi>()
      .mockResolvedValueOnce({ available: true, modified: true, etag: '"a"', value: release(currentBuild) })
      .mockResolvedValueOnce({ available: true, modified: false, etag: '"a"' })
      .mockResolvedValueOnce({ available: true, modified: true, etag: '"b"', value: release(nextBuild) });
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });

    render(<UpdateIndicator api={api} currentBuildId={currentBuild} gameId="game" onUpdate={vi.fn()} />);
    await act(async () => Promise.resolve());
    expect(screen.queryByRole('button', { name: 'Update available' })).not.toBeInTheDocument();

    await act(async () => {
      vi.advanceTimersByTime(60_000);
      await Promise.resolve();
    });
    expect(api).toHaveBeenNthCalledWith(2, 'game', '"a"');
    expect(screen.queryByRole('button', { name: 'Update available' })).not.toBeInTheDocument();

    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();
    });
    expect(screen.getByRole('button', { name: 'Update available' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Update available' })).toHaveClass(
      'ogm-glass-button',
      'update-indicator',
    );
  });

  it('offers no update inside a room, yet still reports the new release', async () => {
    vi.useFakeTimers();
    const api = vi
      .fn<PublishedApi>()
      .mockResolvedValueOnce({ available: true, modified: true, etag: '"a"', value: release(currentBuild) })
      .mockResolvedValueOnce({ available: true, modified: true, etag: '"b"', value: release(nextBuild) });
    const onPublishedRelease = vi.fn();
    const props = { api, currentBuildId: currentBuild, gameId: 'game', onPublishedRelease, onUpdate: vi.fn() };
    const view = render(<UpdateIndicator {...props} inRoom />);
    await act(async () => {
      await Promise.resolve();
      vi.advanceTimersByTime(60_000);
      await Promise.resolve();
    });
    expect(onPublishedRelease).toHaveBeenLastCalledWith(release(nextBuild));
    expect(screen.queryByRole('button', { name: 'Update available' })).not.toBeInTheDocument();
    view.rerender(<UpdateIndicator {...props} />);
    expect(screen.getByRole('button', { name: 'Update available' })).toBeVisible();
  });

  it('hides when the optional published route is unavailable', async () => {
    const api = vi.fn<PublishedApi>().mockResolvedValue({ available: false });
    render(<UpdateIndicator api={api} currentBuildId={currentBuild} gameId="game" onUpdate={vi.fn()} />);
    await act(async () => Promise.resolve());
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('uses the first published response as a quiet baseline', async () => {
    const api = vi.fn<PublishedApi>().mockResolvedValue({
      available: true,
      modified: true,
      etag: '"published"',
      value: release(nextBuild),
    });

    render(<UpdateIndicator api={api} currentBuildId={currentBuild} gameId="game" onUpdate={vi.fn()} />);
    await act(async () => Promise.resolve());

    expect(screen.queryByRole('button', { name: 'Update available' })).not.toBeInTheDocument();
  });

  it('reports non-capability polling failures', async () => {
    const api = vi.fn<PublishedApi>().mockRejectedValue(new Error('offline'));
    const onError = vi.fn();
    render(
      <UpdateIndicator api={api} currentBuildId={currentBuild} gameId="game" onError={onError} onUpdate={vi.fn()} />,
    );

    await act(async () => Promise.resolve());

    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'offline' }));
  });
});
