import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AnalyticsEventSchema, FrameStatsSchema } from '@ogm/contracts/browser';

import type { PlayEvent } from '../../features/creator-analytics/api';
import type { GameFrameController } from '../../features/editor/frame';
import { useCreatorPlayEvents } from './creator-play-events';

const gameId = 'g_01K8Z6Y7X8P9Q0R1S2T3V4W5X9';
const branchId = 'b_01K8Z6Y7X8P9Q0R1S2T3V4W5X7';
const releaseId = 'release_01K8Z6Y7X8P9Q0R1S2T3V4W5XA';
const buildId = 'build_01K8Z6Y7X8P9Q0R1S2T3V4W5XB';
const wireEvent = AnalyticsEventSchema.omit({ gameId: true, pseudoUserId: true });

function setup(principalScope: string | undefined = 'player-session', storesAttempts = true) {
  vi.useFakeTimers();
  const fetch = vi.fn<(url: string, options: RequestInit) => Promise<Response>>();
  fetch.mockImplementation(async () => Response.json({ accepted: 1, rejected: 0, reasons: [] }));
  vi.stubGlobal('fetch', fetch);
  const frame = {
    onEvent: vi.fn<GameFrameController['onEvent']>(() => vi.fn()),
    onPaused: vi.fn<NonNullable<GameFrameController['onPaused']>>(() => vi.fn()),
  };
  const input: Parameters<typeof useCreatorPlayEvents>[0] = {
    frame,
    gameId,
    branchId,
    releaseId,
    build: 'published',
    buildId,
    principalScope,
    storesAttempts,
  };
  const view = renderHook((props) => useCreatorPlayEvents(props), { initialProps: input });
  const emit = (kind: Parameters<Parameters<GameFrameController['onEvent']>[0]>[0], payload: unknown) =>
    frame.onEvent.mock.lastCall?.[0](kind, payload);
  return { ...view, emit, fetch, frame, input };
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('useCreatorPlayEvents', () => {
  // The editor's chat reads how fights end from the same frame. That must not start a record of what players do.
  it('stores nothing that a game says of a player’s attempts, unless that is on', () => {
    const { emit, fetch, unmount } = setup(undefined, false);
    emit('analytics', { name: 'attempt_start', scope: 'arena' });
    emit('analytics', { name: 'attempt_end', scope: 'arena', outcome: 'fail', marker: 'chief' });
    emit('checkpoint', {});
    unmount();
    const { events } = JSON.parse(String(fetch.mock.lastCall?.[1].body)) as { events: PlayEvent[] };
    expect(events.map(({ name }) => name)).toEqual(['session_start', 'marker', 'session_end']);
  });

  it('batches valid analytics and checkpoints with host identity on the interval', () => {
    const { emit, fetch } = setup();
    emit('analytics', { name: 'attempt_start', scope: 'caves', sessionId: 'game-forgery', releaseId: 'old' });
    emit('checkpoint', { props: { email: 'unused@example.test' } });
    emit('analytics', { name: 'attempt_end', scope: 'caves', outcome: 'complete', marker: 'exit' });
    emit('analytics', { name: 'attempt_end', scope: 'caves', outcome: 'unknown' });
    emit('achievement', { op: 'award', key: 'badge' });
    expect(fetch).not.toHaveBeenCalled();

    act(() => vi.advanceTimersByTime(15_000));

    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      `/api/v1/games/${gameId}/play-events`,
      expect.objectContaining({ credentials: 'include', method: 'POST', keepalive: false }),
    );
    const body = JSON.parse(String(fetch.mock.lastCall?.[1].body));
    expect(body.events).toEqual([
      expect.objectContaining({ name: 'session_start' }),
      expect.objectContaining({ name: 'attempt_start', scope: 'caves' }),
      expect.objectContaining({ name: 'marker', marker: 'checkpoint' }),
      expect.objectContaining({ name: 'attempt_end', scope: 'caves', outcome: 'complete', marker: 'exit' }),
    ]);
    expect(wireEvent.array().safeParse(body.events).success).toBe(true);
    for (const event of body.events) {
      expect(event).toMatchObject({ branchId, releaseId, env: 'published', sessionId: body.events[0].sessionId });
      expect(event.sessionId).not.toBe('game-forgery');
      expect(event).not.toHaveProperty('props');
    }
  });

  it('flushes the tail on pagehide with credentials and does not resend it during cleanup', () => {
    const { emit, fetch, unmount } = setup();
    emit('analytics', { name: 'complete' });
    act(() => window.dispatchEvent(new Event('pagehide')));
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      `/api/v1/games/${gameId}/play-events`,
      expect.objectContaining({ credentials: 'include', keepalive: true }),
    );
    const { events } = JSON.parse(String(fetch.mock.lastCall?.[1].body));
    expect(events.map(({ name }: { name: string }) => name)).toEqual(['session_start', 'complete', 'session_end']);
    unmount();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('discards queued play events if the verified session changes', () => {
    const { emit, fetch, rerender, input } = setup();
    emit('analytics', { name: 'complete' });
    rerender({ ...input, principalScope: undefined });
    act(() => vi.advanceTimersByTime(15_000));
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('useCreatorPlayEvents frame timing', () => {
  it('sends one frame summary in every eighth batch and makes no request of its own', () => {
    const { fetch } = setup();
    const batches = () => fetch.mock.calls.map(([, options]) => JSON.parse(String(options.body)).events as PlayEvent[]);
    const summaries = () => batches().flatMap((events) => events.filter(({ name }) => name === 'frame_stats'));

    act(() => vi.advanceTimersByTime(15_000 * 7));
    expect(summaries()).toEqual([]);
    act(() => vi.advanceTimersByTime(15_000));
    // Batches only go when there is something to send: the session start, then the summary.
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(batches()[1]!.map(({ name }) => name)).toEqual(['frame_stats']);
    act(() => vi.advanceTimersByTime(15_000 * 7));
    expect(fetch).toHaveBeenCalledTimes(2);
    act(() => vi.advanceTimersByTime(15_000));
    expect(summaries()).toHaveLength(2);

    const [first] = summaries();
    expect(wireEvent.safeParse(first).success).toBe(true);
    expect(Object.keys(first!.props!).sort()).toEqual([
      'buckets',
      'buildId',
      'deviceKind',
      'dpr',
      'height',
      'width',
      'worstMs',
    ]);
    expect(FrameStatsSchema.parse(first!.props)).toEqual(first!.props);
    expect(first).toMatchObject({ branchId, releaseId, env: 'published', props: { buildId } });
    expect(first).not.toHaveProperty('scope');
  });

  it('counts no frames while the host has the game paused', () => {
    const { fetch, frame } = setup();
    act(() => vi.advanceTimersByTime(1_000));
    act(() => frame.onPaused.mock.lastCall?.[0](true));
    act(() => vi.advanceTimersByTime(60_000));
    act(() => frame.onPaused.mock.lastCall?.[0](false));
    act(() => vi.advanceTimersByTime(1_000));
    act(() => window.dispatchEvent(new Event('pagehide')));
    const { events } = JSON.parse(String(fetch.mock.lastCall?.[1].body));
    const { buckets, worstMs } = events.find(({ name }: PlayEvent) => name === 'frame_stats').props;
    expect(buckets.reduce((total: number, count: number) => total + count, 0)).toBeLessThan(130);
    expect(worstMs).toBeLessThanOrEqual(17);
  });

  it('adds the last frame summary before the session end, in the final batch', () => {
    const { fetch } = setup();
    act(() => vi.advanceTimersByTime(1_000));
    act(() => window.dispatchEvent(new Event('pagehide')));
    expect(fetch).toHaveBeenCalledTimes(1);
    const { events } = JSON.parse(String(fetch.mock.lastCall?.[1].body));
    expect(events.map(({ name }: { name: string }) => name)).toEqual(['session_start', 'frame_stats', 'session_end']);
  });

  it('keeps the session through a rebuild, names the new build, and sends none for no build', () => {
    const { fetch, rerender, input } = setup();
    const rebuilt = 'build_01K8Z6Y7X8P9Q0R1S2T3V4W5XC';
    const events = () => fetch.mock.calls.flatMap(([, options]) => JSON.parse(String(options.body)).events);
    rerender({ ...input, buildId: rebuilt });
    act(() => vi.advanceTimersByTime(15_000 * 8));
    expect(events().map(({ name }: PlayEvent) => name)).toEqual(['session_start', 'frame_stats']);
    expect(events()[1].props.buildId).toBe(rebuilt);
    rerender({ ...input, buildId: 'build_00000000000000000000000000' });
    act(() => vi.advanceTimersByTime(15_000 * 8));
    expect(events()).toHaveLength(2);
  });
});

describe('useCreatorPlayEvents system reloads', () => {
  const reloads = (fetch: ReturnType<typeof setup>['fetch']) =>
    fetch.mock.calls
      .flatMap(([, options]) => JSON.parse(String(options.body)).events as PlayEvent[])
      .filter(({ name }) => name === 'frame_stats')
      .map(({ props }) => (props as { reloadedMidMatch?: number }).reloadedMidMatch ?? 0);
  const start = (input: ReturnType<typeof setup>['input']) =>
    renderHook((props) => useCreatorPlayEvents(props), { initialProps: input });
  /** The system kills the page: it runs no cleanup and sends nothing, so its marker stays as it was. */
  const kill = (page: { unmount: () => void }, fetch: ReturnType<typeof setup>['fetch']) => {
    const marker = localStorage.getItem('ogm.in-match');
    page.unmount();
    if (marker) localStorage.setItem('ogm.in-match', marker);
    fetch.mockClear();
  };
  const leave = (event = new PageTransitionEvent('pagehide', { persisted: false })) =>
    act(() => window.dispatchEvent(event));

  it('counts a session that starts again within 30 s without a leave, and every reload before a summary', () => {
    localStorage.clear();
    const first = setup();
    act(() => vi.advanceTimersByTime(15_000));
    kill(first, first.fetch);
    act(() => vi.advanceTimersByTime(10_000));
    const second = start(first.input);
    act(() => vi.advanceTimersByTime(5_000));
    kill(second, first.fetch);
    // A restart before any summary (a changed release, or StrictMode) carries the count on.
    start(first.input).unmount();
    start(first.input);
    act(() => vi.advanceTimersByTime(1_000));
    leave();
    expect(reloads(first.fetch)).toEqual([2]);
    const summary = first.fetch.mock.calls
      .flatMap(([, options]) => JSON.parse(String(options.body)).events as PlayEvent[])
      .find(({ name }) => name === 'frame_stats')!;
    expect(FrameStatsSchema.parse(summary.props)).toMatchObject({ reloadedMidMatch: 2 });
  });

  it('counts none after a clean leave, a reload by the player, or a page kept for Back', () => {
    localStorage.clear();
    const { fetch, input, unmount } = setup();
    act(() => vi.advanceTimersByTime(15_000));
    unmount();
    const second = start(input);
    act(() => vi.advanceTimersByTime(15_000));
    leave();
    second.unmount();
    const third = start(input);
    act(() => vi.advanceTimersByTime(15_000));
    expect(reloads(fetch)).toEqual([0, 0]);
    // Kept for Back, then dropped by the browser with no cleanup, and opened again.
    leave(new PageTransitionEvent('pagehide', { persisted: true }));
    kill(third, fetch);
    start(input);
    act(() => vi.advanceTimersByTime(1_000));
    leave();
    expect(reloads(fetch)).toEqual([0]);
  });
});

describe('useCreatorPlayEvents load restarts', () => {
  it('reports an automatic reload of a stalled load in one summary only, across the new frame', () => {
    localStorage.clear();
    const { fetch, input, rerender } = setup();
    const summaries = () =>
      fetch.mock.calls
        .flatMap(([, options]) => JSON.parse(String(options.body)).events as PlayEvent[])
        .filter(({ name }) => name === 'frame_stats')
        .map(({ props }) => props as { loadRestarts?: number });
    act(() => vi.advanceTimersByTime(1_000));
    // The reload replaces the frame, so a new session begins; the screen now counts one restart.
    const frame = { onEvent: vi.fn(() => vi.fn()), onPaused: vi.fn(() => vi.fn()) };
    rerender({ ...input, frame, loadRestarts: 1 });
    act(() => vi.advanceTimersByTime(15_000 * 8));
    act(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false })));
    const sent = summaries();
    expect(sent.length).toBeGreaterThan(1);
    expect(sent.map(({ loadRestarts }) => loadRestarts).filter((count) => count !== undefined)).toEqual([1]);
    expect(FrameStatsSchema.parse(sent.find(({ loadRestarts }) => loadRestarts)!)).toMatchObject({ loadRestarts: 1 });
  });
});
