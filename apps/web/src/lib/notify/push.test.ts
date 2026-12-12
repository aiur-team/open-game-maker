import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Notify = typeof import('./index') & typeof import('./slice');

let notify: Notify;
let calls: { url: string; init?: RequestInit }[];

function respond(routes: Record<string, () => Response>) {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      return routes[url]?.() ?? new Response('', { status: 404 });
    }),
  );
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

beforeEach(async () => {
  vi.resetModules();
  notify = { ...(await import('./index')), ...(await import('./slice')) };
  const subscription = {
    toJSON: () => ({ endpoint: 'https://push.example/abc', keys: { p256dh: 'pk', auth: 'au' }, expirationTime: null }),
  };
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { ready: Promise.resolve({ pushManager: { subscribe: vi.fn(async () => subscription) } }) },
  });
});

afterEach(() => vi.unstubAllGlobals());

describe('subscribePush', () => {
  it('registers the browser subscription with the backend', async () => {
    respond({
      '/api/v1/push/vapid-public-key': () => json({ publicKey: 'BEl6' }),
      '/api/v1/push/subscriptions': () => json({}, 201),
    });

    await notify.subscribePush();

    const post = calls.find((c) => c.url === '/api/v1/push/subscriptions');
    expect(post?.init?.method).toBe('POST');
    expect(JSON.parse(post!.init!.body as string)).toEqual({
      endpoint: 'https://push.example/abc',
      keys: { p256dh: 'pk', auth: 'au' },
    });
  });

  it('posts nothing while the backend has no push key route yet', async () => {
    respond({});

    await expect(notify.subscribePush()).rejects.toMatchObject({ name: 'ApiError', status: 404 });
    expect(calls.map((c) => c.url)).toEqual(['/api/v1/push/vapid-public-key']);
  });
});

describe('requestPushPermission', () => {
  it('remembers a denial so the prompt is not offered again', async () => {
    vi.stubGlobal('Notification', { requestPermission: vi.fn(async () => 'denied') });
    expect(notify.canAskForPush()).toBe(true);

    await notify.requestPushPermission();

    expect(notify.canAskForPush()).toBe(false);
  });
});

describe('useNotificationFeed', () => {
  class FakeEventSource extends EventTarget {
    static CLOSED = 2;
    static instances: FakeEventSource[] = [];
    readyState = 0;
    onopen: (() => void) | null = null;
    onerror: (() => void) | null = null;
    close = vi.fn();
    constructor(public url: string) {
      super();
      FakeEventSource.instances.push(this);
    }
    fail() {
      this.readyState = FakeEventSource.CLOSED;
      this.onerror?.();
    }
  }

  beforeEach(() => {
    FakeEventSource.instances = [];
    vi.stubGlobal('EventSource', FakeEventSource);
  });

  afterEach(() => vi.useRealTimers());

  it('shows a notification title and body for a finished build', () => {
    const listener = vi.fn();
    const unsubscribe = notify.subscribeNotification(listener);
    const { unmount } = renderHook(() => notify.useNotificationFeed());
    const source = FakeEventSource.instances.at(-1)!;

    expect(source.url).toBe('/api/v1/notifications/stream');
    source.dispatchEvent(
      new MessageEvent('build.done', {
        data: JSON.stringify({ title: 'Build complete', body: 'Mossy Leap is built', url: '/builds/1' }),
      }),
    );

    expect(notify.notifyState().toasts).toEqual([]);
    expect(listener).toHaveBeenCalledOnce();
    expect(listener).toHaveBeenCalledWith('build.done', expect.any(MessageEvent));
    unsubscribe();
    unmount();
    expect(source.close).toHaveBeenCalled();
  });

  it('offers Play for playable builds and keeps failed builds in the updates feed', () => {
    const { unmount } = renderHook(() => notify.useNotificationFeed('owner'));
    const source = FakeEventSource.instances.at(-1)!;
    for (const [body, data] of [
      ['Forest road', { gameId: 'g_failed', ok: 0 }],
      ['g_ready', { gameId: 'g_ready', ok: 1 }],
      ['Forest road', { firstPlayableGameId: 'g_first' }],
    ]) {
      source.dispatchEvent(
        new MessageEvent('build.done', {
          data: JSON.stringify({ title: 'Build result', body, data }),
        }),
      );
    }

    expect(notify.notifyState().toasts.map(({ text, play }) => [text, play])).toEqual([
      ['Your build is ready to try', { gameId: 'g_ready', title: 'game' }],
      ['Forest road is ready to try', { gameId: 'g_first', title: 'Forest road' }],
    ]);
    unmount();
  });

  it('does not reopen a playable toast when the same notification is delivered again', () => {
    const emitPlayable = (id: string) =>
      FakeEventSource.instances.at(-1)!.dispatchEvent(
        new MessageEvent('build.done', {
          data: JSON.stringify({ id, body: 'Forest road', data: { firstPlayableGameId: 'g_first' } }),
        }),
      );

    const firstFeed = renderHook(() => notify.useNotificationFeed('owner'));
    emitPlayable('n_first');
    expect(notify.notifyState().toasts).toHaveLength(1);
    notify.dismissToast(notify.notifyState().toasts[0]!.id);
    firstFeed.unmount();

    const nextFeed = renderHook(() => notify.useNotificationFeed('owner'));
    emitPlayable('n_first');
    expect(notify.notifyState().toasts).toEqual([]);
    expect(notify.notifyState().updates.at(-1)?.gameId).toBe('g_first');
    emitPlayable('n_second');
    expect(notify.notifyState().toasts).toHaveLength(1);
    nextFeed.unmount();
  });

  it('keeps first-playable updates for different games with the same title', () => {
    const { unmount } = renderHook(() => notify.useNotificationFeed('owner'));
    const source = FakeEventSource.instances.at(-1)!;
    for (const gameId of ['g_first', 'g_second', 'g_first']) {
      source.dispatchEvent(
        new MessageEvent('build.done', {
          data: JSON.stringify({
            title: 'Your game is playable',
            body: 'Forest road',
            data: { firstPlayableGameId: gameId },
          }),
        }),
      );
    }

    const state = notify.notifyState();
    expect(state.unreadUpdates).toBe(2);
    for (const gameId of ['g_first', 'g_second']) {
      expect(notify.scopedUpdates(state, 'owner', gameId)).toMatchObject({
        unread: 1,
        updates: [{ gameId, text: 'Your game is playable — Forest road' }],
      });
    }
    unmount();
  });

  it('replays an unread asset update with its evidence into the owner updates', async () => {
    respond({
      '/api/v1/notifications?unread=1&kind=asset.update&limit=100': () =>
        json([
          {
            id: 'n_asset',
            kind: 'asset.update',
            title: 'New version: KayKit',
            body: '7 → 8',
            data: { text: 'New models', storeUrl: 'https://example.test/pack' },
          },
        ]),
    });
    const { unmount } = renderHook(() => notify.useNotificationFeed('owner'));
    FakeEventSource.instances.at(-1)!.onopen?.();
    await waitFor(() =>
      expect(notify.notifyState().updates).toContainEqual(
        expect.objectContaining({
          text: 'New version: KayKit — 7 → 8',
          asset: { noticeId: 'n_asset', text: 'New models', storeUrl: 'https://example.test/pack' },
        }),
      ),
    );
    unmount();
  });

  it('does not replay a notice already received and read while the query was in flight', async () => {
    let release!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => {
      release = resolve;
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url.includes('kind=asset.update')
          ? pending
          : url.endsWith('/read')
            ? new Response(null, { status: 204 })
            : json([]),
      ),
    );
    const item = {
      id: 'n_asset',
      kind: 'asset.update',
      title: 'New version: KayKit',
      body: '7 → 8',
      data: { text: 'New models', storeUrl: 'https://example.test/pack' },
    };
    const { unmount } = renderHook(() => notify.useNotificationFeed('owner'));
    const source = FakeEventSource.instances.at(-1)!;
    source.onopen?.();
    source.dispatchEvent(new MessageEvent('asset.update', { data: JSON.stringify(item) }));
    expect(notify.notifyState().unreadUpdates).toBe(1);
    notify.readUpdates();
    await act(async () => {
      release(json([item]));
      await pending;
    });
    expect(notify.notifyState().unreadUpdates).toBe(0);
    expect(notify.notifyState().updates).toHaveLength(1);
    unmount();
  });

  it('loads the next unread asset batch after the first hundred are acknowledged', async () => {
    const items = Array.from({ length: 101 }, (_, i) => ({
      id: `n_${i}`,
      kind: 'asset.update',
      title: `Pack ${i}`,
      body: '1 → 2',
      data: { text: 'Release', storeUrl: `https://example.test/${i}` },
    }));
    const unread = new Set(items.map((item) => item.id));
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.includes('kind=asset.update')) return json(items.filter((item) => unread.has(item.id)).slice(0, 100));
        const match = /\/notifications\/(n_\d+)\/read$/.exec(url);
        if (match) {
          unread.delete(match[1]!);
          return new Response(null, { status: 204 });
        }
        return json([]);
      }),
    );
    const { unmount } = renderHook(() => notify.useNotificationFeed('owner'));
    FakeEventSource.instances.at(-1)!.onopen?.();
    await waitFor(() => expect(notify.notifyState().unreadUpdates).toBe(100));
    await act(async () => {
      notify.readUpdates();
    });
    await waitFor(() => expect(notify.notifyState().unreadUpdates).toBe(1));
    expect(notify.notifyState().updates.at(-1)?.asset?.noticeId).toBe('n_100');
    unmount();
  });

  it('shows the notification body when the title is empty', () => {
    const { unmount } = renderHook(() => notify.useNotificationFeed());
    const source = FakeEventSource.instances.at(-1)!;

    source.dispatchEvent(
      new MessageEvent('job.started', { data: JSON.stringify({ title: '', body: 'Build started' }) }),
    );

    expect(notify.notifyState().toasts).toEqual([]);
    unmount();
  });

  it('shows a review reminder from the notification stream', () => {
    const { unmount } = renderHook(() => notify.useNotificationFeed());
    const source = FakeEventSource.instances.at(-1)!;
    source.dispatchEvent(
      new MessageEvent('review.reminder', {
        data: JSON.stringify({ title: 'A review is waiting', body: 'Lantern Bay' }),
      }),
    );
    expect(notify.notifyState().toasts).toEqual([]);
    unmount();
  });

  it('shows a new-review batch from the stream and notifies subscribers', () => {
    const listener = vi.fn();
    const unsubscribe = notify.subscribeNotification(listener);
    const { unmount } = renderHook(() => notify.useNotificationFeed());
    const source = FakeEventSource.instances.at(-1)!;
    source.dispatchEvent(
      new MessageEvent('review.ready', {
        data: JSON.stringify({ title: 'Reviews are ready', body: 'New items are waiting for your review.' }),
      }),
    );
    expect(notify.notifyState().toasts).toEqual([]);
    expect(listener).toHaveBeenCalledWith('review.ready', expect.any(MessageEvent));
    unsubscribe();
    unmount();
  });

  it('replays an unread new-review batch after reconnect and marks it read', async () => {
    respond({
      '/api/v1/notifications?unread=1&kind=review.ready&limit=100': () =>
        json([{ id: 'n-ready', kind: 'review.ready', title: 'Reviews are ready', body: 'New items are waiting.' }]),
      '/api/v1/notifications/n-ready/read': () => new Response(null, { status: 204 }),
    });
    const { unmount } = renderHook(() => notify.useNotificationFeed());
    const source = FakeEventSource.instances.at(-1)!;
    source.onopen?.();
    await waitFor(() =>
      expect(
        calls.some((call) => call.url === '/api/v1/notifications/n-ready/read' && call.init?.method === 'POST'),
      ).toBe(true),
    );
    expect(notify.notifyState().toasts).toEqual([]);
    unmount();
  });

  it('shows an unread review reminder after reconnecting and marks it read', async () => {
    respond({
      '/api/v1/notifications?unread=1&kind=review.reminder&limit=100': () =>
        json([{ id: 'n-1', kind: 'review.reminder', title: 'A review is waiting', body: 'Lantern Bay' }]),
      '/api/v1/notifications/n-1/read': () => new Response(null, { status: 204 }),
    });
    const { unmount } = renderHook(() => notify.useNotificationFeed());
    const source = FakeEventSource.instances.at(-1)!;
    source.onopen?.();
    await waitFor(() =>
      expect(calls.some((call) => call.url === '/api/v1/notifications/n-1/read' && call.init?.method === 'POST')).toBe(
        true,
      ),
    );
    expect(notify.notifyState().toasts).toEqual([]);
    source.dispatchEvent(
      new MessageEvent('review.reminder', {
        data: JSON.stringify({ id: 'n-1', title: 'A review is waiting', body: 'Lantern Bay' }),
      }),
    );
    expect(notify.notifyState().toasts).toHaveLength(0);
    unmount();
  });

  it('clears updates and review deduplication when the creator changes', () => {
    const { rerender, unmount } = renderHook(({ owner }) => notify.useNotificationFeed(owner), {
      initialProps: { owner: 'creator-a' },
    });
    const first = FakeEventSource.instances.at(-1)!;
    first.dispatchEvent(
      new MessageEvent('review.ready', { data: JSON.stringify({ id: 'shared', title: 'Private update' }) }),
    );
    expect(notify.notifyState().updates.map((item) => item.text)).toEqual(['Private update']);
    rerender({ owner: 'creator-b' });
    expect(notify.notifyState().updates).toEqual([]);
    const second = FakeEventSource.instances.at(-1)!;
    first.dispatchEvent(new MessageEvent('job.started', { data: 'Stale update' }));
    second.dispatchEvent(
      new MessageEvent('review.ready', { data: JSON.stringify({ id: 'shared', title: 'New update' }) }),
    );
    expect(notify.notifyState().updates.map((item) => item.text)).toEqual(['New update']);
    unmount();
  });

  it('shares one connection until the final feed user unmounts', () => {
    const first = renderHook(() => notify.useNotificationFeed());
    const second = renderHook(() => notify.useNotificationFeed());
    const source = FakeEventSource.instances[0]!;

    expect(FakeEventSource.instances).toHaveLength(1);
    first.unmount();
    expect(source.close).not.toHaveBeenCalled();

    second.unmount();
    expect(source.close).toHaveBeenCalledOnce();
  });

  it('keeps a shared listener until its final subscriber unmounts', () => {
    const listener = vi.fn();
    const first = notify.subscribeNotification(listener);
    const second = notify.subscribeNotification(listener);
    const feed = renderHook(() => notify.useNotificationFeed());
    const source = FakeEventSource.instances[0]!;

    first();
    source.dispatchEvent(new MessageEvent('job.started', { data: 'Build started' }));
    expect(listener).toHaveBeenCalledOnce();

    second();
    source.dispatchEvent(new MessageEvent('job.started', { data: 'Another build started' }));
    expect(listener).toHaveBeenCalledOnce();
    feed.unmount();
  });

  it('stops reopening after five failed open attempts', async () => {
    vi.useFakeTimers();
    const { unmount } = renderHook(() => notify.useNotificationFeed());

    for (let failedAttempt = 1; failedAttempt < 5; failedAttempt++) {
      FakeEventSource.instances.at(-1)!.fail();
      await vi.advanceTimersByTimeAsync(1000 * 2 ** failedAttempt);
      expect(FakeEventSource.instances).toHaveLength(failedAttempt + 1);
    }

    FakeEventSource.instances.at(-1)!.fail();
    await vi.runOnlyPendingTimersAsync();
    expect(FakeEventSource.instances).toHaveLength(5);
    unmount();
  });
});
