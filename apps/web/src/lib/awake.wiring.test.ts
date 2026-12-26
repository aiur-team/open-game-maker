// @vitest-environment jsdom
/* The notification feed, the editor's stream and its lease follow the tab's state (#3002). */
import { focusManager } from '@tanstack/react-query';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { queryClient } from '../app/query';
import { subscribeChat } from '../features/build-chat/stream';
import type { VoiceAvailability } from '../features/build-chat/voice';
import { keepVoiceProbed, useHoldAwake } from '../features/build-chat/voice-refresh';
import { LeaseController } from '../features/editor/lease';
import { connectTransactionStream } from '../features/editor/stream';
import { useThreadPolling, useThreadStore } from '../features/executor-thread/thread';
import { useNotificationFeed } from './notify/feed';
import { IDLE_AFTER_MS, isAwake, refetchOnWake, watchAwake } from './awake';

const feed = vi.hoisted(() => ({ api: vi.fn(async () => []), sse: vi.fn() }));
vi.mock('./api/client', async (original) => ({ ...(await original()), api: feed.api, sse: feed.sse }));

let visibility: DocumentVisibilityState = 'visible';
let stopWatching: () => void;

function show(next: DocumentVisibilityState): void {
  visibility = next;
  document.dispatchEvent(new Event('visibilitychange'));
}

function fakeSource() {
  const target = new EventTarget();
  return Object.assign(target, {
    close: vi.fn(),
    onopen: undefined as undefined | (() => void),
    emit: (name: string, data: object, lastEventId: string) =>
      target.dispatchEvent(new MessageEvent(name, { data: JSON.stringify(data), lastEventId })),
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  visibility = 'visible';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
  stopWatching = watchAwake();
});

afterEach(() => {
  cleanup();
  stopWatching();
  focusManager.setFocused(undefined);
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe('a tab nobody is looking at', () => {
  it('closes the notification stream when hidden, resumes after the last event, and reads lists once', () => {
    const sources = [fakeSource(), fakeSource(), fakeSource()];
    for (const source of sources) feed.sse.mockReturnValueOnce(source);
    renderHook(() => useNotificationFeed('owner'));
    sources[0]!.onopen!();
    const read = feed.api.mock.calls.length;
    sources[0]!.onopen!();
    expect(feed.api).toHaveBeenCalledTimes(read);
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    sources[0]!.emit('asset.update', {}, '');
    expect(invalidate).not.toHaveBeenCalled();
    /* The server's cursor, before any event has arrived. */
    sources[0]!.dispatchEvent(new MessageEvent('cursor', { data: 'n_0' }));
    show('hidden');
    show('visible');
    expect(feed.sse).toHaveBeenLastCalledWith('/notifications/stream?lastEventId=n_0');
    sources[1]!.emit('job.started', { title: 'Started' }, 'n_1');
    const announced = invalidate.mock.calls[0]![0]!.predicate!;
    expect(announced({ queryKey: ['game-previews', 'g'] } as never)).toBe(true);
    expect(announced({ queryKey: ['design', 'g'] } as never)).toBe(false);

    show('hidden');
    expect(sources[1]!.close).toHaveBeenCalled();
    expect(feed.sse).toHaveBeenCalledTimes(2);
    show('visible');
    expect(feed.sse).toHaveBeenLastCalledWith('/notifications/stream?lastEventId=n_1');
  });

  it('drops the editor stream when idle and reopens it after the last revision', async () => {
    const sources = [fakeSource(), fakeSource()];
    const open = vi.fn().mockReturnValueOnce(sources[0]).mockReturnValueOnce(sources[1]);
    const stream = connectTransactionStream({ gameId: 'g', branch: 'main', after: 4, receive: vi.fn(), open });
    sources[0]!.emit('tx', { rev: 7 }, '7');

    await vi.advanceTimersByTimeAsync(IDLE_AFTER_MS);
    expect(sources[0]!.close).toHaveBeenCalled();
    window.dispatchEvent(new Event('pointerdown'));
    expect(open).toHaveBeenCalledTimes(2);
    expect(open.mock.calls[1]![2]).toBe(7);
    stream.close();
  });

  it('closes the chat stream when idle and resumes after the last row', async () => {
    const sources = [fakeSource(), fakeSource()];
    const make = vi.fn().mockReturnValueOnce(sources[0]).mockReturnValueOnce(sources[1]);
    const stop = subscribeChat('j', 0, vi.fn(), make);
    sources[0]!.emit('message', { id: 'm' }, '9');
    await vi.advanceTimersByTimeAsync(IDLE_AFTER_MS);
    expect(sources[0]!.close).toHaveBeenCalled();
    window.dispatchEvent(new Event('pointerdown'));
    expect(make).toHaveBeenLastCalledWith('/api/v1/jobs/j/chat?since=9');
    stop();
  });
});

describe('calls, idle wakes and the lease', () => {
  it('reads the thread slowly, quickly during a voice call, and not at all while hidden', async () => {
    feed.api.mockResolvedValue({ messages: [], next_after: 0, queued: [] } as never);
    const { unmount } = renderHook(() => useThreadPolling('owner', true));
    await vi.advanceTimersByTimeAsync(29_000);
    expect(feed.api).toHaveBeenCalledTimes(1);
    await act(async () => useThreadStore.setState({ voice: true }));
    const before = feed.api.mock.calls.length;
    await vi.advanceTimersByTimeAsync(3_000);
    expect(feed.api.mock.calls.length).toBe(before + 1);
    show('hidden');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(feed.api.mock.calls.length).toBe(before + 1);
    useThreadStore.setState({ voice: false });
    unmount();
  });

  it('asks for a voice token again when a failed refresh left it stale', async () => {
    const token = { token: 't', url: 'wss://voice', expires_at: '2030-01-01T00:00:00.000Z' };
    const probes = feed.api.mockResolvedValueOnce(token as never).mockRejectedValueOnce(new Error('offline'));
    probes.mockResolvedValue(token as never);
    const availability = { current: { available: false } as VoiceAvailability };
    const stop = keepVoiceProbed({ kind: 'executor', game_id: 'core', creator_id: 'owner' }, availability);
    for (let minute = 0; minute < 5; minute += 1) {
      window.dispatchEvent(new Event('pointerdown'));
      await act(() => vi.advanceTimersByTimeAsync(60_000));
    }
    expect(availability.current.available).toBe(true);
    stop();
  });

  it('stays awake for the length of a voice call', async () => {
    const call = renderHook(({ calling }) => useHoldAwake(calling), { initialProps: { calling: true } });
    await vi.advanceTimersByTimeAsync(IDLE_AFTER_MS * 2);
    expect(isAwake()).toBe(true);
    call.rerender({ calling: false });
    await vi.advanceTimersByTimeAsync(IDLE_AFTER_MS);
    expect(isAwake()).toBe(false);
  });

  it('refreshes only polled queries after an idle spell, and everything after a hidden one', async () => {
    const once = { observers: [{ options: {} }] } as never;
    const polled = { observers: [{ options: { refetchInterval: 30_000 } }] } as never;
    await vi.advanceTimersByTimeAsync(IDLE_AFTER_MS);
    window.dispatchEvent(new Event('pointerdown'));
    // A function is asked (#3705): one that has stopped polling loads once, like a query with no interval.
    const interval = ({ state }: { state: { built: boolean } }) => (state.built ? false : 5_000);
    const asked = (built: boolean) => ({ state: { built }, observers: [{ options: { refetchInterval: interval } }] });
    expect([refetchOnWake(once), refetchOnWake(polled)]).toEqual([false, true]);
    expect([refetchOnWake(asked(true)), refetchOnWake(asked(false))]).toEqual([false, true]);
    show('hidden');
    show('visible');
    expect(refetchOnWake(once)).toBe(true);
  });

  it('sends no edit-lease heartbeats while idle and one as soon as it wakes', async () => {
    const ok = { ok: true as const, lease: { token: 1, expiresAt: '2026-11-01T00:00:00.000Z' } };
    const heartbeat = vi.fn(async () => ok);
    const lease = new LeaseController({
      api: { acquire: async () => ok, heartbeat, release: async () => ok },
      onLost: vi.fn(),
    });
    await lease.start();
    await vi.advanceTimersByTimeAsync(IDLE_AFTER_MS);
    const sent = heartbeat.mock.calls.length;
    await vi.advanceTimersByTimeAsync(600_000);
    expect(heartbeat).toHaveBeenCalledTimes(sent);
    window.dispatchEvent(new Event('keydown'));
    expect(heartbeat.mock.calls.length).toBeGreaterThan(sent);
    await lease.stop();
  });
});
