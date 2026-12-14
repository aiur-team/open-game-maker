import { describe, expect, it, vi } from 'vitest';

import {
  AiurHttpError,
  MAX_REPLAY_BEHIND,
  SLOW_READ_MS,
  subscribeEvents,
  type AiurClient,
  type EventRecord,
  type PhoenixChannelLike,
  type PhoenixSocketLike,
} from '../src/index.js';

class FakeChannel implements PhoenixChannelLike {
  readonly handlers = new Map<string, Array<(payload: unknown) => void>>();
  joinPayload: Record<string, unknown>;

  constructor(joinPayload: Record<string, unknown>) {
    this.joinPayload = joinPayload;
  }

  on(event: string, callback: (payload: unknown) => void): number {
    const callbacks = this.handlers.get(event) ?? [];
    callbacks.push(callback);
    this.handlers.set(event, callbacks);
    return callbacks.length;
  }

  join() {
    return {
      receive: (status: string, callback: (payload: unknown) => void) => {
        if (status === 'ok') queueMicrotask(() => callback({}));
        return this.join();
      },
    };
  }

  leave(): void {}

  pushRecord(payload: unknown): void {
    for (const callback of this.handlers.get('record') ?? []) callback(payload);
  }

  pushHeartbeat(headSeq: number): void {
    for (const callback of this.handlers.get('heartbeat') ?? []) callback({ head_seq: headSeq, observed_at: 'x' });
  }
}

class FakeSocket implements PhoenixSocketLike {
  readonly channelInstance: FakeChannel;
  private closeCallbacks: Array<() => void> = [];
  private errorCallbacks: Array<() => void> = [];

  constructor(payload: Record<string, unknown>) {
    this.channelInstance = new FakeChannel(payload);
  }

  channel(): PhoenixChannelLike {
    return this.channelInstance;
  }

  connect(): void {}
  disconnect(): void {}
  onClose(callback: () => void): number {
    this.closeCallbacks.push(callback);
    return this.closeCallbacks.length;
  }
  onError(callback: () => void): number {
    this.errorCallbacks.push(callback);
    return this.errorCallbacks.length;
  }
  close(): void {
    for (const callback of this.closeCallbacks) callback();
  }
}

function headPage(head: number) {
  return { records: [], oldest_seq: 1, head_seq: head, epoch: 'e1', instance: 'local' };
}

function fakeClient(
  eventsToken = vi.fn().mockResolvedValue({ token: 'token', expires_in_seconds: 300 }),
  events = vi.fn().mockResolvedValue(headPage(1000)),
): AiurClient {
  return {
    baseUrl: 'http://127.0.0.1:4000',
    eventsToken,
    events,
  } as unknown as AiurClient;
}

function collectSockets() {
  const sockets: FakeSocket[] = [];
  const socketFactory = (_url: string, _params: unknown, joinPayload: Record<string, unknown>) => {
    const socket = new FakeSocket(joinPayload);
    sockets.push(socket);
    return socket;
  };
  return { sockets, socketFactory };
}

function exportedEvent(seq: number): EventRecord {
  return {
    type: 'event',
    seq,
    v: 1,
    instance: 'local',
    id: seq,
    topic: 'ticket.142.lifecycle.changed',
    class: 'live',
    occurred_at: null,
    observed_at: '2026-10-31T18:00:00Z',
    source: 'test',
    refs: {},
    attrs: { lifecycle: 'running' },
    payload: { lifecycle: 'running' },
    payload_version: 1,
    anchor: null,
  };
}

async function until(check: () => boolean): Promise<void> {
  for (let index = 0; index < 50; index += 1) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  throw new Error('condition not reached');
}

describe('subscribeEvents', () => {
  it('delivers ordered records and joins with the requested cursor and topics', async () => {
    const sockets: FakeSocket[] = [];
    const controller = new AbortController();
    const onRecord = vi.fn<(record: EventRecord) => void>();
    const promise = subscribeEvents(
      fakeClient(),
      {
        after: 10,
        patterns: ['ticket.142.#'],
        onRecord,
        onReset: vi.fn(),
        onError: vi.fn(),
        signal: controller.signal,
      },
      {
        socketFactory: (_url, _params, joinPayload) => {
          const socket = new FakeSocket(joinPayload);
          sockets.push(socket);
          return socket;
        },
        sleep: async () => undefined,
      },
    );
    await until(() => sockets.length === 1);

    sockets[0]!.channelInstance.pushRecord(exportedEvent(11));
    sockets[0]!.channelInstance.pushRecord(exportedEvent(12));

    expect(sockets[0]!.channelInstance.joinPayload).toEqual({ after: 10, topics: ['ticket.142.#'] });
    expect(onRecord.mock.calls.map(([record]) => record.seq)).toEqual([11, 12]);
    controller.abort();
    await promise;
  });

  it('re-tokens on auth_expiring and rejoins at the last sequence', async () => {
    const eventsToken = vi.fn().mockResolvedValue({ token: 'token', expires_in_seconds: 300 });
    const sockets: FakeSocket[] = [];
    const controller = new AbortController();
    const promise = subscribeEvents(
      fakeClient(eventsToken),
      {
        after: 10,
        patterns: ['ticket.142.#'],
        onRecord: vi.fn(),
        onReset: vi.fn(),
        onError: vi.fn(),
        signal: controller.signal,
      },
      {
        socketFactory: (_url, _params, joinPayload) => {
          const socket = new FakeSocket(joinPayload);
          sockets.push(socket);
          return socket;
        },
        sleep: async () => undefined,
      },
    );
    await until(() => sockets.length === 1);
    sockets[0]!.channelInstance.pushRecord(exportedEvent(11));
    sockets[0]!.channelInstance.pushRecord({ type: 'auth_expiring', in_ms: 30000 });
    await until(() => sockets.length === 2);

    expect(eventsToken).toHaveBeenCalledTimes(2);
    expect(sockets[1]!.channelInstance.joinPayload).toEqual({ after: 11, topics: ['ticket.142.#'] });
    controller.abort();
    await promise;
  });

  it('delivers exporter gaps and resumes after their sequence', async () => {
    const sockets: FakeSocket[] = [];
    const controller = new AbortController();
    const onRecord = vi.fn<(record: EventRecord) => void>();
    const promise = subscribeEvents(
      fakeClient(),
      {
        after: 0,
        patterns: [],
        onRecord,
        onReset: vi.fn(),
        onError: vi.fn(),
        signal: controller.signal,
      },
      {
        socketFactory: (_url, _params, joinPayload) => {
          const socket = new FakeSocket(joinPayload);
          sockets.push(socket);
          return socket;
        },
        sleep: async () => undefined,
      },
    );
    await until(() => sockets.length === 1);
    sockets[0]!.channelInstance.pushRecord({
      type: 'gap',
      seq: 1,
      scope: '*',
      reason: 'exporter_start',
      from: null,
      to: '2026-10-31T18:00:00Z',
    });
    sockets[0]!.close();
    await until(() => sockets.length === 2);

    expect(onRecord).toHaveBeenCalledWith(expect.objectContaining({ type: 'gap', seq: 1 }));
    expect(sockets[1]!.channelInstance.joinPayload).toEqual({ after: 1, topics: [] });
    controller.abort();
    await promise;
  });

  it('surfaces resets and reconnects from the reset head', async () => {
    const sockets: FakeSocket[] = [];
    const controller = new AbortController();
    const onReset = vi.fn();
    const promise = subscribeEvents(
      fakeClient(),
      {
        after: 10,
        patterns: ['ticket.142.#'],
        onRecord: vi.fn(),
        onReset,
        onError: vi.fn(),
        signal: controller.signal,
      },
      {
        socketFactory: (_url, _params, joinPayload) => {
          const socket = new FakeSocket(joinPayload);
          sockets.push(socket);
          return socket;
        },
        sleep: async () => undefined,
      },
    );
    await until(() => sockets.length === 1);
    sockets[0]!.channelInstance.pushRecord({ type: 'reset', oldest_seq: 800, head_seq: 900, epoch: 'new' });
    sockets[0]!.close();
    await until(() => sockets.length === 2);

    expect(onReset).toHaveBeenCalledWith({ oldest_seq: 800, head_seq: 900, epoch: 'new' });
    expect(sockets[1]!.channelInstance.joinPayload).toEqual({ after: 900, topics: ['ticket.142.#'] });
    controller.abort();
    await promise;
  });

  it('backs off after a socket close', async () => {
    const sockets: FakeSocket[] = [];
    const sleep = vi.fn().mockResolvedValue(undefined);
    const controller = new AbortController();
    const promise = subscribeEvents(
      fakeClient(),
      {
        after: 0,
        patterns: [],
        onRecord: vi.fn(),
        onReset: vi.fn(),
        onError: vi.fn(),
        signal: controller.signal,
      },
      {
        socketFactory: (_url, _params, joinPayload) => {
          const socket = new FakeSocket(joinPayload);
          sockets.push(socket);
          return socket;
        },
        sleep,
        random: () => 0.5,
      },
    );
    await until(() => sockets.length === 1);
    sockets[0]!.close();
    await until(() => sockets.length === 2);

    expect(sleep).toHaveBeenCalledWith(1000, controller.signal);
    controller.abort();
    await promise;
  });

  it('surfaces a feature-disabled record and stops reconnecting', async () => {
    const sockets: FakeSocket[] = [];
    const onError = vi.fn();
    const controller = new AbortController();
    const promise = subscribeEvents(
      fakeClient(),
      {
        after: 0,
        patterns: [],
        onRecord: vi.fn(),
        onReset: vi.fn(),
        onError,
        signal: controller.signal,
      },
      {
        socketFactory: (_url, _params, joinPayload) => {
          const socket = new FakeSocket(joinPayload);
          sockets.push(socket);
          return socket;
        },
        sleep: async () => undefined,
      },
    );
    await until(() => sockets.length === 1);
    sockets[0]!.channelInstance.pushRecord({ type: 'error', code: 'feature_disabled' });
    await promise;

    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code: 'feature_disabled' }));
    expect(sockets).toHaveLength(1);
  });

  // #1554: a join from a stale cursor made the games daemon replay and decode its whole journal on every reconnect.
  it('reads the head without a cursor and joins at head, as a reset, when the cursor is far behind', async () => {
    const { sockets, socketFactory } = collectSockets();
    const events = vi.fn().mockResolvedValue(headPage(52_000));
    const onReset = vi.fn();
    const controller = new AbortController();
    const promise = subscribeEvents(
      fakeClient(undefined, events),
      {
        after: 0,
        patterns: ['ticket.*.lifecycle.changed'],
        onRecord: vi.fn(),
        onReset,
        onError: vi.fn(),
        signal: controller.signal,
      },
      { socketFactory, sleep: async () => undefined },
    );
    await until(() => sockets.length === 1);

    expect(events).toHaveBeenCalledWith(undefined, 1, ['ticket.*.lifecycle.changed']);
    expect(onReset).toHaveBeenCalledWith({ oldest_seq: 1, head_seq: 52_000, epoch: 'e1' });
    expect(sockets[0]!.channelInstance.joinPayload).toEqual({ after: 52_000, topics: ['ticket.*.lifecycle.changed'] });
    controller.abort();
    await promise;
  });

  it('replays a cursor that is close behind head instead of skipping it', async () => {
    const { sockets, socketFactory } = collectSockets();
    const onReset = vi.fn();
    const controller = new AbortController();
    const promise = subscribeEvents(
      fakeClient(undefined, vi.fn().mockResolvedValue(headPage(10 + MAX_REPLAY_BEHIND))),
      { after: 10, patterns: [], onRecord: vi.fn(), onReset, onError: vi.fn(), signal: controller.signal },
      { socketFactory, sleep: async () => undefined },
    );
    await until(() => sockets.length === 1);

    expect(onReset).not.toHaveBeenCalled();
    expect(sockets[0]!.channelInstance.joinPayload).toMatchObject({ after: 10 });
    controller.abort();
    await promise;
  });

  // A rare topic matches nothing for hours; without heartbeats the cursor stays at its last match and every rejoin
  // rescans everything since.
  it('advances to the previous heartbeat head, reports it, and rejoins there', async () => {
    const { sockets, socketFactory } = collectSockets();
    const onPosition = vi.fn();
    const controller = new AbortController();
    const promise = subscribeEvents(
      fakeClient(),
      {
        after: 10,
        patterns: [],
        onRecord: vi.fn(),
        onReset: vi.fn(),
        onPosition,
        onError: vi.fn(),
        signal: controller.signal,
      },
      { socketFactory, sleep: async () => undefined },
    );
    await until(() => sockets.length === 1);
    const channel = sockets[0]!.channelInstance;
    channel.pushHeartbeat(400);
    expect(onPosition).not.toHaveBeenCalled();
    channel.pushHeartbeat(450);
    channel.pushHeartbeat(450);
    expect(onPosition.mock.calls).toEqual([[400], [450]]);

    channel.pushRecord({ type: 'auth_expiring', in_ms: 30000 });
    await until(() => sockets.length === 2);
    expect(sockets[1]!.channelInstance.joinPayload).toMatchObject({ after: 450 });
    controller.abort();
    await promise;
  });

  it('waits out the backoff before joining when the head read is slow', async () => {
    const { sockets, socketFactory } = collectSockets();
    const sleep = vi.fn().mockResolvedValue(undefined);
    let clock = 0;
    const events = vi.fn(async () => {
      clock += SLOW_READ_MS + 1;
      return headPage(1000);
    });
    const controller = new AbortController();
    const promise = subscribeEvents(
      fakeClient(undefined, events),
      { after: 990, patterns: [], onRecord: vi.fn(), onReset: vi.fn(), onError: vi.fn(), signal: controller.signal },
      { socketFactory, sleep, random: () => 0.5, now: () => clock },
    );
    await until(() => sockets.length === 1);

    expect(sleep).toHaveBeenCalledWith(1000, controller.signal);
    controller.abort();
    await promise;
  });

  // After a journal reset, a cursor past head names records that no longer exist: join at the new head.
  it('joins at head, as a reset, when the cursor is ahead of head', async () => {
    const { sockets, socketFactory } = collectSockets();
    const onReset = vi.fn();
    const controller = new AbortController();
    const promise = subscribeEvents(
      fakeClient(undefined, vi.fn().mockResolvedValue(headPage(1000))),
      { after: 5000, patterns: [], onRecord: vi.fn(), onReset, onError: vi.fn(), signal: controller.signal },
      { socketFactory, sleep: async () => undefined },
    );
    await until(() => sockets.length === 1);

    expect(onReset).toHaveBeenCalledWith({ oldest_seq: 1, head_seq: 1000, epoch: 'e1' });
    expect(sockets[0]!.channelInstance.joinPayload).toMatchObject({ after: 1000 });
    controller.abort();
    await promise;
  });

  it('reports a failed head read, backs off and retries before joining', async () => {
    const { sockets, socketFactory } = collectSockets();
    const onError = vi.fn();
    const sleep = vi.fn().mockResolvedValue(undefined);
    const events = vi.fn().mockRejectedValueOnce(new Error('timeout')).mockResolvedValue(headPage(1000));
    const controller = new AbortController();
    const promise = subscribeEvents(
      fakeClient(undefined, events),
      { after: 990, patterns: [], onRecord: vi.fn(), onReset: vi.fn(), onError, signal: controller.signal },
      { socketFactory, sleep, random: () => 0.5 },
    );
    await until(() => sockets.length === 1);

    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'timeout' }));
    expect(sleep).toHaveBeenCalledWith(1000, controller.signal);
    expect(events).toHaveBeenCalledTimes(2);
    controller.abort();
    await promise;
  });

  it('forgets the heartbeat head seen before a reset', async () => {
    const { sockets, socketFactory } = collectSockets();
    const onPosition = vi.fn();
    const controller = new AbortController();
    const promise = subscribeEvents(
      fakeClient(),
      {
        after: 990,
        patterns: [],
        onRecord: vi.fn(),
        onReset: vi.fn(),
        onPosition,
        onError: vi.fn(),
        signal: controller.signal,
      },
      { socketFactory, sleep: async () => undefined },
    );
    await until(() => sockets.length === 1);
    const channel = sockets[0]!.channelInstance;
    channel.pushHeartbeat(5000);
    channel.pushRecord({ type: 'reset', oldest_seq: 1, head_seq: 20, epoch: 'e2' });
    channel.pushHeartbeat(30);
    expect(onPosition).not.toHaveBeenCalled();
    channel.pushHeartbeat(40);
    expect(onPosition.mock.calls).toEqual([[30]]);
    controller.abort();
    await promise;
  });

  it('stops for good when the head read says the feed is disabled', async () => {
    const { sockets, socketFactory } = collectSockets();
    const onError = vi.fn();
    const events = vi.fn().mockRejectedValue(new AiurHttpError(404, 'feature_disabled', 'disabled', 'games'));
    await subscribeEvents(
      fakeClient(undefined, events),
      { after: 0, patterns: [], onRecord: vi.fn(), onReset: vi.fn(), onError, signal: new AbortController().signal },
      { socketFactory, sleep: async () => undefined },
    );

    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code: 'feature_disabled' }));
    expect(sockets).toHaveLength(0);
  });
});
