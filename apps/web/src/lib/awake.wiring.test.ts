// @vitest-environment jsdom
/* The notification feed, the editor's stream and its lease follow the tab's state (#3002). */
import { focusManager } from '@tanstack/react-query';
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LeaseController } from '../features/editor/lease';
import { connectTransactionStream } from '../features/editor/stream';
import { useNotificationFeed } from './notify/feed';
import { IDLE_AFTER_MS, watchAwake } from './awake';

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
    const sources = [fakeSource(), fakeSource()];
    feed.sse.mockReturnValueOnce(sources[0]).mockReturnValueOnce(sources[1]);
    renderHook(() => useNotificationFeed('owner'));
    sources[0]!.onopen!();
    const read = feed.api.mock.calls.length;
    sources[0]!.onopen!();
    expect(feed.api).toHaveBeenCalledTimes(read);
    sources[0]!.emit('job.started', { title: 'Started' }, 'n_1');

    show('hidden');
    expect(sources[0]!.close).toHaveBeenCalled();
    expect(feed.sse).toHaveBeenCalledTimes(1);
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
    expect(open.mock.calls[1]![2]).toBeGreaterThanOrEqual(4);
    stream.close();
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
