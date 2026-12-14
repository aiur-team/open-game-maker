import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const renderModel = vi.hoisted(() => vi.fn());
vi.mock('./scenery-thumbnail-renderer', () => ({ renderSceneryThumbnail: renderModel }));
import { SceneryThumbnail } from './SceneryThumbnail';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('SceneryThumbnail', () => {
  it('waits until the item enters the viewport before loading its model', async () => {
    let notify!: IntersectionObserverCallback;
    const observe = vi.fn();
    const disconnect = vi.fn();
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: IntersectionObserverCallback) {
          notify = callback;
        }
        observe = observe;
        disconnect = disconnect;
      },
    );
    renderModel.mockResolvedValue('data:image/png;base64,YQ==');
    render(<SceneryThumbnail url="/locked/tree.glb" />);
    expect(renderModel).not.toHaveBeenCalled();
    notify([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver);
    await waitFor(() => expect(renderModel).toHaveBeenCalledOnce());
    expect(disconnect).toHaveBeenCalled();
  });
  it('renders the locked model thumbnail when the palette item is visible', async () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    renderModel.mockResolvedValue('data:image/png;base64,YQ==');
    render(<SceneryThumbnail url="/locked/tree.glb" />);
    await waitFor(() => expect(screen.getByRole('presentation')).toHaveAttribute('src', 'data:image/png;base64,YQ=='));
    expect(renderModel).toHaveBeenCalledWith('/locked/tree.glb', 0, expect.any(Function));
  });
  it('retries a failed visible preview and cancels pending retries on unmount', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('IntersectionObserver', undefined);
    renderModel
      .mockRejectedValueOnce(new Error('temporarily unavailable'))
      .mockResolvedValue('data:image/png;base64,YQ==');
    const view = render(<SceneryThumbnail url="/locked/tree.glb" />);
    await act(async () => {});
    expect(renderModel).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(renderModel).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('presentation')).toHaveAttribute('src', 'data:image/png;base64,YQ==');
    renderModel.mockRejectedValue(new Error('unavailable'));
    view.rerender(<SceneryThumbnail url="/locked/other.glb" />);
    await act(async () => {});
    view.unmount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(renderModel).toHaveBeenCalledTimes(3);
  });
  it('pauses retries while the palette item is offscreen', async () => {
    vi.useFakeTimers();
    let notify!: IntersectionObserverCallback;
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: IntersectionObserverCallback) {
          notify = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    renderModel.mockRejectedValueOnce(new Error('unavailable')).mockResolvedValue('data:image/png;base64,YQ==');
    render(<SceneryThumbnail url="/locked/tree.glb" />);
    await act(async () => {
      notify([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver);
    });
    expect(renderModel).toHaveBeenCalledTimes(1);
    await act(async () => {
      notify([{ isIntersecting: false } as IntersectionObserverEntry], {} as IntersectionObserver);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(renderModel).toHaveBeenCalledTimes(1);
    await act(async () => {
      notify([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver);
    });
    expect(renderModel).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('presentation')).toHaveAttribute('src', 'data:image/png;base64,YQ==');
  });
});
