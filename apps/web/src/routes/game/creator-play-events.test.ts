import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AnalyticsEventSchema } from '@ogm/contracts/browser';

import type { GameFrameController } from '../../features/editor/frame';
import { useCreatorPlayEvents } from './creator-play-events';

const gameId = 'g_01K8Z6Y7X8P9Q0R1S2T3V4W5X9';
const branchId = 'b_01K8Z6Y7X8P9Q0R1S2T3V4W5X7';
const releaseId = 'release_01K8Z6Y7X8P9Q0R1S2T3V4W5XA';
const wireEvent = AnalyticsEventSchema.omit({ gameId: true, pseudoUserId: true });

function setup(principalScope: string | undefined = 'player-session') {
  vi.useFakeTimers();
  const fetch = vi.fn<(url: string, options: RequestInit) => Promise<Response>>();
  fetch.mockImplementation(async () => Response.json({ accepted: 1, rejected: 0, reasons: [] }));
  vi.stubGlobal('fetch', fetch);
  const frame = { onEvent: vi.fn<GameFrameController['onEvent']>(() => vi.fn()) };
  const input: Parameters<typeof useCreatorPlayEvents>[0] = {
    frame,
    gameId,
    branchId,
    releaseId,
    build: 'published',
    principalScope,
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
