import { expect, it, vi } from 'vitest';
import { boundedResume, resumeFailures, sampleResumeSelection, waitForBackground } from '../src/qa-resume-check.js';

it('counts an already-visible selection at zero without waiting for animation frames', async () => {
  vi.useFakeTimers();
  const frame = vi.fn();
  const spotlight = { getBoundingClientRect: () => ({ height: 645 }) };
  const cell = { dataset: { gameId: 'game-1' }, querySelector: () => spotlight };
  const dispatch = vi.fn();
  vi.stubGlobal('document', { querySelectorAll: () => [cell], dispatchEvent: dispatch });
  vi.stubGlobal('window', { dispatchEvent: vi.fn() });
  vi.stubGlobal('PageTransitionEvent', Event);
  vi.stubGlobal('requestAnimationFrame', frame);
  vi.stubGlobal('getComputedStyle', () => ({ visibility: 'visible' }));
  try {
    const result = sampleResumeSelection('game-1');
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await result).toBe(0);
    expect(dispatch).toHaveBeenCalledOnce();
    expect(frame).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

it('records an already-visible phone spotlight without waiting for delayed timers', async () => {
  vi.useFakeTimers();
  const cell = {
    dataset: { gameId: 'game-1' },
    querySelector: () => ({ getBoundingClientRect: () => ({ height: 403 }) }),
  };
  vi.stubGlobal('document', { querySelectorAll: () => [cell], dispatchEvent: vi.fn() });
  vi.stubGlobal('window', { dispatchEvent: vi.fn() });
  vi.stubGlobal('PageTransitionEvent', Event);
  vi.stubGlobal('getComputedStyle', () => ({ visibility: 'visible', opacity: '1' }));
  try {
    expect(await sampleResumeSelection('game-1')).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

it('reports slow synchronous resume handlers even when the selection stays visible', async () => {
  let time = 0;
  const now = vi.spyOn(performance, 'now').mockImplementation(() => time);
  const cell = {
    dataset: { gameId: 'game-1' },
    querySelector: () => ({ getBoundingClientRect: () => ({ height: 645 }) }),
  };
  vi.stubGlobal('document', {
    querySelectorAll: () => [cell],
    dispatchEvent: () => {
      time = 1_200;
    },
  });
  vi.stubGlobal('window', { dispatchEvent: vi.fn() });
  vi.stubGlobal('PageTransitionEvent', Event);
  vi.stubGlobal('getComputedStyle', () => ({ visibility: 'visible' }));
  try {
    expect(await sampleResumeSelection('game-1')).toBe(1_200);
  } finally {
    now.mockRestore();
    vi.unstubAllGlobals();
  }
});

it('waits for a frame when the selection is initially absent', async () => {
  let time = 0;
  const now = vi.spyOn(performance, 'now').mockImplementation(() => time);
  const spotlight = { getBoundingClientRect: () => ({ height: 645 }) };
  const cell = { dataset: { gameId: 'game-1' }, querySelector: () => (time ? spotlight : null) };
  const frame = vi.fn((callback: FrameRequestCallback) => {
    time += 500;
    callback(time);
    return 1;
  });
  vi.stubGlobal('document', { querySelectorAll: () => [cell], dispatchEvent: vi.fn() });
  vi.stubGlobal('window', { dispatchEvent: vi.fn() });
  vi.stubGlobal('PageTransitionEvent', Event);
  vi.stubGlobal('requestAnimationFrame', frame);
  vi.stubGlobal('getComputedStyle', () => ({ visibility: 'visible' }));
  try {
    expect(await sampleResumeSelection('game-1')).toBe(500);
    expect(frame).toHaveBeenCalledTimes(2);
  } finally {
    now.mockRestore();
    vi.unstubAllGlobals();
  }
});

it('does not count a hidden spotlight with positive height as visible at resume', async () => {
  let time = 0;
  const now = vi.spyOn(performance, 'now').mockImplementation(() => time);
  const spotlight = { getBoundingClientRect: () => ({ height: 645 }) };
  const cell = { dataset: { gameId: 'game-1' }, querySelector: () => spotlight };
  vi.stubGlobal('document', { querySelectorAll: () => [cell], dispatchEvent: vi.fn() });
  vi.stubGlobal('window', { dispatchEvent: vi.fn() });
  vi.stubGlobal('PageTransitionEvent', Event);
  vi.stubGlobal('getComputedStyle', () => ({ visibility: time < 500 ? 'hidden' : 'visible' }));
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    time += 500;
    callback(time);
    return 1;
  });
  try {
    expect(await sampleResumeSelection('game-1')).toBe(500);
  } finally {
    now.mockRestore();
    vi.unstubAllGlobals();
  }
});

it('does not count a spotlight under a transparent ancestor as visible at resume', async () => {
  let time = 0;
  const now = vi.spyOn(performance, 'now').mockImplementation(() => time);
  const parent = { parentElement: null };
  const spotlight = { parentElement: parent, getBoundingClientRect: () => ({ height: 645 }) };
  const cell = { dataset: { gameId: 'game-1' }, querySelector: () => spotlight };
  vi.stubGlobal('document', { querySelectorAll: () => [cell], dispatchEvent: vi.fn() });
  vi.stubGlobal('window', { dispatchEvent: vi.fn() });
  vi.stubGlobal('PageTransitionEvent', Event);
  vi.stubGlobal('getComputedStyle', (element: unknown) => ({
    visibility: 'visible',
    opacity: element === parent && time < 500 ? '0' : '1',
  }));
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    time += 500;
    callback(time);
    return 1;
  });
  try {
    expect(await sampleResumeSelection('game-1')).toBe(500);
  } finally {
    now.mockRestore();
    vi.unstubAllGlobals();
  }
});

it.each([
  [30_000, 3_000, 30_000],
  [300_000, 3_000, 300_000],
  [30_000, 10_000, 32_000],
])('keeps a %i ms background interval around a %i ms control', async (target, controlMs, expected) => {
  let time = 0;
  const wait = vi.fn(async (ms: number) => {
    time += ms;
  });
  const actual = await waitForBackground(
    wait,
    async () => {
      time += controlMs;
    },
    target,
    () => time,
  );
  expect(actual).toBe(expected);
  expect(time).toBe(expected);
});

it('reports a missing or slow selected game after resume', () => {
  expect(
    resumeFailures([
      { viewport: 'phone', backgroundMs: 30_000, elapsedMs: 500 },
      { viewport: 'phone', backgroundMs: 300_000, elapsedMs: 1_001 },
      { viewport: 'tablet', backgroundMs: 30_000, elapsedMs: null },
    ]),
  ).toEqual([
    'phone: selected game did not return within 1 s after 300 s',
    'tablet: selected game did not return within 1 s after 30 s',
  ]);
});

it('bounds a renderer that never returns a frame', async () => {
  vi.useFakeTimers();
  try {
    const result = expect(boundedResume(new Promise(() => {}), 5_000)).rejects.toThrow('Browser stopped responding');
    await vi.advanceTimersByTimeAsync(5_000);
    await result;
  } finally {
    vi.useRealTimers();
  }
});
