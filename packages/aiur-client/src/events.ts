import { Socket } from 'phoenix';

import { AiurContractError, AiurEventFeedError, AiurHttpError } from './errors.js';
import {
  EventRecordSchema,
  type EventRecord,
  type ExportedEvent,
  type GapRecord,
  type ResetRecord,
} from './schemas.js';
import type { AiurClient } from './client.js';

export interface PhoenixJoinPushLike {
  receive(status: string, callback: (payload: unknown) => void): PhoenixJoinPushLike;
}

export interface PhoenixChannelLike {
  on(event: string, callback: (payload: unknown) => void): number;
  join(): PhoenixJoinPushLike;
  leave(): void;
}

export interface PhoenixSocketLike {
  channel(topic: string, payload: Record<string, unknown>): PhoenixChannelLike;
  connect(): void;
  disconnect(): void;
  onClose(callback: () => void): number;
  onError(callback: () => void): number;
}

export type SubscribeEventsOptions = {
  after: number;
  patterns: string[];
  onRecord(record: ExportedEvent | GapRecord): void;
  onReset(reset: Omit<ResetRecord, 'type'>): void;
  // A sequence every matching record up to which has been delivered (from the daemon's heartbeats): a safe cursor.
  onPosition?(seq: number): void;
  onError(error: Error): void;
  signal: AbortSignal;
};

export type SubscribeEventsDependencies = {
  socketFactory?: (
    url: string,
    params: { token: string },
    joinPayload: { after: number; topics: string[] },
  ) => PhoenixSocketLike;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  random?: () => number;
  now?: () => number;
};

// A join replays the journal from its cursor to head in one daemon process, and a filtered feed scans every record in
// between. Further behind than this (aiur's own live-reset distance), the join starts at head instead, as a reset.
export const MAX_REPLAY_BEHIND = 2_000;
// A head read slower than this means the daemon is struggling: wait out the backoff before joining.
export const SLOW_READ_MS = 5_000;

type DisconnectReason = 'abort' | 'closed' | 'retoken' | 'terminal';

export async function subscribeEvents(
  client: AiurClient,
  options: SubscribeEventsOptions,
  dependencies: SubscribeEventsDependencies = {},
): Promise<void> {
  const socketFactory = dependencies.socketFactory ?? defaultSocketFactory;
  const wait = dependencies.sleep ?? abortableSleep;
  const random = dependencies.random ?? Math.random;
  const clock = dependencies.now ?? Date.now;
  const socketUrl = `${client.baseUrl.replace(/^http/, 'ws')}/events`;
  let cursor = options.after;
  let backoffMs = 1000;

  while (!options.signal.aborted) {
    let token: string;
    try {
      token = (await client.eventsToken()).token;
    } catch (error) {
      options.onError(asError(error));
      await wait(jitter(backoffMs, random), options.signal).catch(() => undefined);
      backoffMs = Math.min(backoffMs * 2, 30_000);
      continue;
    }

    let head: Awaited<ReturnType<AiurClient['events']>>;
    const started = clock();
    try {
      head = await client.events(undefined, 1, options.patterns);
    } catch (error) {
      if (error instanceof AiurHttpError && error.code === 'feature_disabled') {
        options.onError(new AiurEventFeedError('feature_disabled'));
        return;
      }
      options.onError(asError(error));
      await wait(jitter(backoffMs, random), options.signal).catch(() => undefined);
      backoffMs = Math.min(backoffMs * 2, 30_000);
      continue;
    }
    if (clock() - started > SLOW_READ_MS) {
      await wait(jitter(backoffMs, random), options.signal).catch(() => undefined);
      backoffMs = Math.min(backoffMs * 2, 30_000);
      if (options.signal.aborted) return;
    }
    if (cursor > head.head_seq || head.head_seq - cursor > MAX_REPLAY_BEHIND) {
      cursor = head.head_seq;
      options.onReset({ oldest_seq: head.oldest_seq, head_seq: head.head_seq, epoch: head.epoch });
    }

    const joinPayload = { after: cursor, topics: options.patterns };
    const socket = socketFactory(socketUrl, { token }, joinPayload);
    const channel = socket.channel('events:feed', joinPayload);
    const reason = await runConnection(
      socket,
      channel,
      options,
      (record) => {
        if (record.type === 'event' || record.type === 'gap') {
          cursor = record.seq;
          options.onRecord(record);
        } else if (record.type === 'reset') {
          cursor = record.head_seq;
          options.onReset({
            oldest_seq: record.oldest_seq,
            head_seq: record.head_seq,
            ...(record.epoch === undefined ? {} : { epoch: record.epoch }),
          });
        }
      },
      () => {
        backoffMs = 1000;
      },
      (seq) => {
        if (seq <= cursor) return;
        cursor = seq;
        options.onPosition?.(seq);
      },
    );

    channel.leave();
    socket.disconnect();
    if (reason === 'abort' || reason === 'terminal') return;
    if (reason === 'retoken') {
      backoffMs = 1000;
      continue;
    }

    await wait(jitter(backoffMs, random), options.signal).catch(() => undefined);
    backoffMs = Math.min(backoffMs * 2, 30_000);
  }
}

async function runConnection(
  socket: PhoenixSocketLike,
  channel: PhoenixChannelLike,
  options: SubscribeEventsOptions,
  onRecord: (record: EventRecord) => void,
  onJoined: () => void,
  onHeartbeat: (seq: number) => void,
): Promise<DisconnectReason> {
  return new Promise((resolve) => {
    let settled = false;
    const settle = (reason: DisconnectReason) => {
      if (settled) return;
      settled = true;
      options.signal.removeEventListener('abort', abort);
      resolve(reason);
    };
    const abort = () => settle('abort');
    options.signal.addEventListener('abort', abort, { once: true });
    socket.onClose(() => settle(options.signal.aborted ? 'abort' : 'closed'));
    socket.onError(() => settle(options.signal.aborted ? 'abort' : 'closed'));
    let previousHead: number | undefined;
    channel.on('record', (payload) => {
      const parsed = EventRecordSchema.safeParse(payload);
      if (!parsed.success) {
        options.onError(new AiurContractError('valid aiur event record', 'invalid event record', parsed.error.message));
        settle('closed');
        return;
      }
      const record = parsed.data;
      if (record.type === 'auth_expiring') {
        settle('retoken');
      } else if (record.type === 'error') {
        options.onError(new AiurEventFeedError(record.code));
        settle(record.code === 'feature_disabled' ? 'terminal' : 'closed');
      } else {
        // A reset may start a new epoch: a head seen before it is no position in the new journal.
        if (record.type === 'reset') previousHead = undefined;
        onRecord(record);
      }
    });
    // A heartbeat's head can be ahead of what the channel has pushed (a record appended a moment before, a backlog
    // still replaying); by the next heartbeat, 25 s later, the channel has sent it. So the previous head is the safe one.
    channel.on('heartbeat', (payload) => {
      const seq = (payload as { head_seq?: unknown } | null)?.head_seq;
      if (typeof seq !== 'number' || !Number.isSafeInteger(seq) || seq < 0) return;
      if (previousHead !== undefined) onHeartbeat(previousHead);
      previousHead = seq;
    });
    channel
      .join()
      .receive('ok', onJoined)
      .receive('error', (payload) => {
        const code = joinErrorCode(payload);
        options.onError(new AiurEventFeedError(code));
        settle(code === 'feature_disabled' ? 'terminal' : 'closed');
      })
      .receive('timeout', () => {
        options.onError(new AiurEventFeedError('join_timeout'));
        settle('closed');
      });
    socket.connect();
    if (options.signal.aborted) settle('abort');
  });
}

function defaultSocketFactory(url: string, params: { token: string }): PhoenixSocketLike {
  return new Socket(url, { params, transport: WebSocket }) as unknown as PhoenixSocketLike;
}

function joinErrorCode(payload: unknown): string {
  if (typeof payload !== 'object' || payload === null) return 'join_failed';
  const reason = (payload as Record<string, unknown>).reason;
  return typeof reason === 'string' ? reason : 'join_failed';
}

function jitter(delay: number, random: () => number): number {
  return Math.round(delay * (0.75 + random() * 0.5));
}

function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function asError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}
