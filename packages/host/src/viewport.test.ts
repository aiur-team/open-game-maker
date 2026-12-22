import { describe, expect, it, vi } from 'vitest';

import { ViewportTracker } from './viewport.js';

describe('ViewportTracker', () => {
  it('sends the container size and safe-area probe insets', () => {
    const container = document.createElement('div');
    vi.spyOn(container, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 800,
      bottom: 600,
      width: 800,
      height: 600,
      toJSON: () => ({}),
    });
    const send = vi.fn();
    const tracker = new ViewportTracker({
      container,
      send,
      raf: (callback) => {
        callback(0);
        return 1;
      },
      observe: () => () => undefined,
      readStyle: () => ({ paddingTop: '44px', paddingRight: '0px', paddingBottom: '34px', paddingLeft: '0px' }),
      dpr: () => 2,
    });
    tracker.sendNow();
    expect(send).toHaveBeenLastCalledWith({
      w: 800,
      h: 600,
      dpr: 2,
      orientation: 'landscape',
      safe: { top: 44, right: 0, bottom: 34, left: 0 },
    });
    tracker.dispose();
  });

  it('counts what the page lays over the game as unsafe, and tells the game when that changes', () => {
    let frame: FrameRequestCallback = () => undefined;
    const observed = new Map<Element, ResizeObserverOptions | undefined>();
    let resized: () => void = () => undefined;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resized = callback;
        }
        observe = (element: Element, options?: ResizeObserverOptions) => observed.set(element, options);
        disconnect = vi.fn();
      },
    );
    const container = document.createElement('div');
    const send = vi.fn();
    let paddingTop = '0px';
    const tracker = new ViewportTracker({
      container,
      send,
      raf: (callback) => {
        frame = callback;
        return 1;
      },
      readStyle: () => ({ paddingTop, paddingRight: '0px', paddingBottom: '0px', paddingLeft: '0px' }),
    });
    const probe = container.firstElementChild as HTMLElement;
    expect(probe.style.paddingTop).toContain('var(--game-cover-top, 0px)');
    expect(observed.get(probe)).toEqual({ box: 'border-box' });
    frame(0);
    paddingTop = '72px';
    resized();
    frame(0);
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ safe: { top: 72, right: 0, bottom: 0, left: 0 } }));
    tracker.dispose();
    vi.unstubAllGlobals();
  });
});
