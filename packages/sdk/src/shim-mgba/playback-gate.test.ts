import { describe, expect, it, vi } from 'vitest';
import { createPlaybackGate } from './playback-gate.js';

describe('emulator startup pause', () => {
  it('preserves a startup hold until the first frame, then follows host changes', () => {
    const engine = { pause: vi.fn(), play: vi.fn() };
    const gate = createPlaybackGate(() => engine);
    gate.setPaused(true);
    expect(engine.pause).not.toHaveBeenCalled();
    gate.firstFrame();
    gate.firstFrame();
    expect(engine.pause).toHaveBeenCalledOnce();
    gate.setPaused(false);
    expect(engine.play).toHaveBeenCalledOnce();
    gate.setPaused(true);
    expect(engine.pause).toHaveBeenCalledTimes(2);
  });
  it('does not pause when the host resumes before the first frame', () => {
    const engine = { pause: vi.fn(), play: vi.fn() };
    const gate = createPlaybackGate(() => engine);
    gate.setPaused(true);
    gate.setPaused(false);
    gate.firstFrame();
    expect(engine.pause).not.toHaveBeenCalled();
    expect(engine.play).not.toHaveBeenCalled();
  });
});
