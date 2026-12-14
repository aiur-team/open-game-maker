import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  measureConcurrentFrames,
  measureScopedConcurrentFrames,
  sampleCanvasFrames,
  sampleNeutralFrames,
} from '../src/qa-concurrent-frame-control.js';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('concurrent frame evidence', () => {
  it('starts the game measurement before the neutral measurement finishes', async () => {
    let finishNeutral!: (sample: {
      frames: number;
      elapsedMs: number;
      startedAtMs: number;
      endedAtMs: number;
      visibilityStart: string;
      visibilityEnd: string;
    }) => void;
    const sample = {
      frames: 3,
      elapsedMs: 10,
      startedAtMs: 20,
      endedAtMs: 30,
      visibilityStart: 'visible',
      visibilityEnd: 'visible',
    };
    const neutral = new Promise<typeof sample>((resolve) => {
      finishNeutral = resolve;
    });
    const game = vi.fn().mockResolvedValue({ ...sample, geometryChanges: 0 });
    const result = measureConcurrentFrames(() => neutral, game);
    await vi.waitFor(() => expect(game).toHaveBeenCalledOnce());
    finishNeutral(sample);
    expect((await result).game.state).toBe('complete');
  });
  it('does not retain untrusted frame values in diagnostics', async () => {
    const sample = {
      frames: 3,
      elapsedMs: 10,
      startedAtMs: 20,
      endedAtMs: 30,
      visibilityStart: 'private grant',
      visibilityEnd: 'visible',
    };
    const result = await measureConcurrentFrames(
      async () => sample,
      async () => ({ ...sample, geometryChanges: 'private grant' as unknown as number }),
    );
    expect(result).toEqual({
      neutral: { state: 'complete', sample: { ...sample, visibilityStart: 'unknown' } },
      game: { state: 'error' },
    });
    expect(JSON.stringify(result)).not.toContain('private grant');
  });
  it('holds the capture slot until a late browser launch has closed', async () => {
    vi.useFakeTimers();
    let finishLaunch!: (browser: { close: () => Promise<void> }) => void;
    const launching = new Promise<{ close: () => Promise<void> }>((resolve) => {
      finishLaunch = resolve;
    });
    const release = vi.fn();
    const close = vi.fn().mockResolvedValue(undefined);
    const verify = {
      acquireSlot: vi.fn().mockResolvedValue({ slot: 'neutral', release }),
      launchWebkit: vi.fn().mockReturnValue(launching),
      launch: vi.fn(),
    };
    const result = measureScopedConcurrentFrames(
      verify as unknown as Pick<typeof import('@ogm/gm-verify'), 'acquireSlot' | 'launch' | 'launchWebkit'>,
      { device: 'iphone', software: true },
      vi.fn(),
    );
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await result).toEqual({ state: 'setup-unavailable' });
    expect(release).not.toHaveBeenCalled();
    finishLaunch({ close });
    await vi.waitFor(() => expect(release).toHaveBeenCalledOnce());
    expect(close).toHaveBeenCalledOnce();
  });

  it('holds the capture slot until a timed-out browser close finishes', async () => {
    vi.useFakeTimers();
    let finishClose!: () => void;
    const closing = new Promise<void>((resolve) => {
      finishClose = resolve;
    });
    const sample = {
      frames: 30,
      elapsedMs: 3000,
      startedAtMs: 1000,
      endedAtMs: 4000,
      visibilityStart: 'visible',
      visibilityEnd: 'visible',
    };
    const release = vi.fn();
    const page = { goto: vi.fn().mockResolvedValue(undefined), evaluate: vi.fn().mockResolvedValue(sample) };
    const context = { newPage: vi.fn().mockResolvedValue(page), close: vi.fn().mockResolvedValue(undefined) };
    const browser = { newContext: vi.fn().mockResolvedValue(context), close: vi.fn().mockReturnValue(closing) };
    const verify = {
      acquireSlot: vi.fn().mockResolvedValue({ slot: 'neutral', release }),
      launchWebkit: vi.fn().mockResolvedValue(browser),
      launch: vi.fn(),
    };
    const result = measureScopedConcurrentFrames(
      verify as unknown as Pick<typeof import('@ogm/gm-verify'), 'acquireSlot' | 'launch' | 'launchWebkit'>,
      { device: 'iphone', software: true },
      async () => ({ ...sample, geometryChanges: 0 }),
    );
    await vi.advanceTimersByTimeAsync(5000);
    await result;
    expect(release).not.toHaveBeenCalled();
    finishClose();
    await vi.waitFor(() => expect(release).toHaveBeenCalledOnce());
  });

  it('uses a second capture slot and browser, then closes both', async () => {
    const neutral = {
      frames: 90,
      elapsedMs: 3000,
      startedAtMs: 1000,
      endedAtMs: 4000,
      visibilityStart: 'visible',
      visibilityEnd: 'visible',
    };
    const game = { ...neutral, geometryChanges: 0 };
    const release = vi.fn();
    const page = { goto: vi.fn().mockResolvedValue(undefined), evaluate: vi.fn().mockResolvedValue(neutral) };
    const context = { newPage: vi.fn().mockResolvedValue(page), close: vi.fn().mockResolvedValue(undefined) };
    const browser = { newContext: vi.fn().mockResolvedValue(context), close: vi.fn().mockResolvedValue(undefined) };
    const verify = {
      acquireSlot: vi.fn().mockResolvedValue({ slot: 'neutral', release }),
      launchWebkit: vi.fn().mockResolvedValue(browser),
      launch: vi.fn(),
    };
    const result = await measureScopedConcurrentFrames(
      verify as unknown as Pick<typeof import('@ogm/gm-verify'), 'acquireSlot' | 'launch' | 'launchWebkit'>,
      { runtimeDir: '/test-runtime', device: 'iphone', software: true },
      async () => game,
    );
    expect(result).toEqual({
      neutral: { state: 'complete', sample: neutral },
      game: { state: 'complete', sample: game },
    });
    expect(verify.acquireSlot).toHaveBeenCalledWith({ runtimeDir: '/test-runtime', waitMs: 5000 });
    expect(verify.launchWebkit).toHaveBeenCalledOnce();
    expect(context.close).toHaveBeenCalledOnce();
    expect(browser.close).toHaveBeenCalledOnce();
    expect(release).toHaveBeenCalledOnce();
  });

  it('reports unavailable and does not evaluate the game if no second slot is available', async () => {
    const game = vi.fn();
    const verify = {
      acquireSlot: vi.fn().mockRejectedValue(new Error('sensitive detail')),
      launch: vi.fn(),
      launchWebkit: vi.fn(),
    };
    const result = await measureScopedConcurrentFrames(
      verify as unknown as Pick<typeof import('@ogm/gm-verify'), 'acquireSlot' | 'launch' | 'launchWebkit'>,
      { device: 'iphone', software: true },
      game,
    );
    expect(result).toEqual({ state: 'setup-unavailable' });
    expect(game).not.toHaveBeenCalled();
    expect(verify.launchWebkit).not.toHaveBeenCalled();
  });
  it('starts both measurements and preserves a successful sample when the other fails', async () => {
    const started: string[] = [];
    const neutral = {
      frames: 90,
      elapsedMs: 3000,
      startedAtMs: 1000,
      endedAtMs: 4000,
      visibilityStart: 'visible',
      visibilityEnd: 'visible',
    };
    const result = await measureConcurrentFrames(
      async () => {
        started.push('neutral');
        return neutral;
      },
      async () => {
        started.push('game');
        throw new Error('private URL');
      },
    );
    expect(started).toEqual(['neutral', 'game']);
    expect(result).toEqual({ neutral: { state: 'complete', sample: neutral }, game: { state: 'error' } });
  });

  it('bounds a stalled measurement without discarding the other result', async () => {
    vi.useFakeTimers();
    const neutral = {
      frames: 90,
      elapsedMs: 3000,
      startedAtMs: 1000,
      endedAtMs: 4000,
      visibilityStart: 'visible',
      visibilityEnd: 'visible',
    };
    const pending = measureConcurrentFrames(
      async () => neutral,
      () => new Promise(() => {}),
      50,
    );
    await vi.advanceTimersByTimeAsync(50);
    expect(await pending).toEqual({ neutral: { state: 'complete', sample: neutral }, game: { state: 'timeout' } });
  });

  it('records frame counts and rectangle changes without storing coordinates', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('document', { visibilityState: 'visible' });
    vi.stubGlobal('requestAnimationFrame', (callback: () => void) => setTimeout(callback, 500));
    let reads = 0;
    const canvas = {
      getBoundingClientRect: () => ({ x: reads++ < 2 ? 0 : 1, y: 0, width: 20, height: 20 }),
    } as unknown as HTMLElement;
    const game = sampleCanvasFrames(canvas);
    const neutral = sampleNeutralFrames();
    await vi.advanceTimersByTimeAsync(3000);
    expect(await game).toMatchObject({
      frames: 5,
      geometryChanges: 1,
      visibilityStart: 'visible',
      visibilityEnd: 'visible',
    });
    expect(await neutral).toMatchObject({ frames: 5, visibilityStart: 'visible', visibilityEnd: 'visible' });
  });

  it('does not claim geometric stability with fewer than two frames', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('document', { visibilityState: 'visible' });
    vi.stubGlobal('requestAnimationFrame', () => 1);
    const canvas = { getBoundingClientRect: () => ({ x: 0, y: 0, width: 20, height: 20 }) } as unknown as HTMLElement;
    const pending = sampleCanvasFrames(canvas);
    await vi.advanceTimersByTimeAsync(3000);
    expect(await pending).toMatchObject({ frames: 0, geometryChanges: null });
  });

  it('records when delayed samples did not overlap', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('document', { visibilityState: 'visible' });
    vi.stubGlobal('requestAnimationFrame', () => 1);
    const canvas = { getBoundingClientRect: () => ({ x: 0, y: 0, width: 20, height: 20 }) } as unknown as HTMLElement;
    const neutral = sampleNeutralFrames();
    await vi.advanceTimersByTimeAsync(3100);
    const game = sampleCanvasFrames(canvas);
    await vi.advanceTimersByTimeAsync(3000);
    expect((await neutral).endedAtMs).toBeLessThan((await game).startedAtMs);
  });
});
