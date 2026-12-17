import { describe, expect, it, vi } from 'vitest';

import { onDrawnFrame } from './drawn-frame.js';
import { notifyThreeRender } from './render-events.js';

function fakeRuntime() {
  const listeners = new Set<() => void>();
  return {
    onFrame(callback: () => void) {
      listeners.add(callback);
      return () => listeners.delete(callback);
    },
    frame: () => listeners.forEach((listener) => listener()),
  };
}

describe('onDrawnFrame', () => {
  it('samples every runtime frame of a game that does not render through Three', () => {
    const runtime = fakeRuntime();
    const sample = vi.fn();
    const stop = onDrawnFrame(runtime, sample);
    runtime.frame();
    runtime.frame();
    expect(sample).toHaveBeenCalledTimes(2);
    stop();
  });

  it('samples only rendered frames once a game renders through Three', () => {
    // A skipped frame leaves a cleared WebGL buffer; sampling it lost Goblin Cellar's older report screenshots (#3038).
    const runtime = fakeRuntime();
    const sample = vi.fn();
    const stop = onDrawnFrame(runtime, sample);
    notifyThreeRender();
    expect(sample).toHaveBeenCalledOnce();
    runtime.frame();
    expect(sample).toHaveBeenCalledOnce();
    notifyThreeRender();
    expect(sample).toHaveBeenCalledTimes(2);
    stop();
    notifyThreeRender();
    runtime.frame();
    expect(sample).toHaveBeenCalledTimes(2);
  });
});
