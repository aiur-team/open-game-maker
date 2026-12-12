import 'fake-indexeddb/auto';

import { deleteDB } from 'idb';
import { expect, it, vi } from 'vitest';

import { ApiError } from '../../../lib/api/client';
import { ScoresOutbox } from './scores-outbox';
import { createWebScoreHost, draftScoreResult, type ScoreRequest } from './scores';

const accountId = 'u-scores';
const submission: ScoreRequest = { t: 'score.submit', payload: { requestId: 's1', board: 'high', value: 500 } };

it('does not persist submissions handled by a draft frame', () => {
  expect(draftScoreResult(submission)).toEqual({
    ok: true,
    submit: { status: 'test', id: 'local', personalBest: false },
  });
});

it('durably queues offline and drains the same identifier when the connection comes back', async () => {
  const dbName = 'ogm-scores-offline-test';
  const target = new EventTarget();
  const outbox = await ScoresOutbox.open(accountId, dbName);
  let online = false;
  const api = {
    post: vi.fn().mockResolvedValue({ id: 'same', status: 'accepted', personalBest: true }),
    get: vi.fn(),
  };
  const host = createWebScoreHost({
    gameId: 'g-real',
    buildId: 'bld-published',
    accountId,
    api,
    online: () => online,
    target,
    openOutbox: () => ScoresOutbox.open(accountId, dbName),
  });
  try {
    const malformedBridgeMessage: unknown = {
      t: 'score.submit',
      payload: { ...submission.payload, run: { invalid: {} } },
    };
    const invalid = await host.handle(malformedBridgeMessage as ScoreRequest);
    expect(invalid).toEqual({ ok: false, error: 'invalid_score' });
    expect(await outbox.pending()).toEqual([]);
    const message = await host.handle(submission);
    expect(message).toMatchObject({ ok: true, submit: { status: 'pending' } });
    const id = message.submit!.id;
    expect(id).toMatch(/^web_[0-9A-HJKMNP-TV-Z]{26}$/u);
    expect(await outbox.pending()).toMatchObject([
      { gameId: 'g-real', body: { id, value: 500, buildId: 'bld-published' } },
    ]);
    expect(api.post).not.toHaveBeenCalled();
    online = true;
    target.dispatchEvent(new Event('online'));
    await vi.waitFor(async () => {
      expect(api.post).toHaveBeenCalledExactlyOnceWith(
        'g-real',
        accountId,
        expect.objectContaining({ id, buildId: 'bld-published' }),
        expect.any(AbortSignal),
      );
      expect(await outbox.pending()).toEqual([]);
    });
  } finally {
    host.dispose();
    outbox.close();
    await deleteDB(dbName);
  }
});

it('keeps a score pending after a transient rate limit and maps device queries to personal scores', async () => {
  const dbName = 'ogm-scores-retry-test';
  const target = new EventTarget();
  const outbox = await ScoresOutbox.open(accountId, dbName);
  const api = {
    post: vi
      .fn()
      .mockRejectedValueOnce(new ApiError(429, { error: 'rate_limited' }))
      .mockResolvedValueOnce({ id: 'same', status: 'duplicate', personalBest: false }),
    get: vi.fn().mockResolvedValue({ entries: [{ player: 'Mia', value: 500 }] }),
  };
  const host = createWebScoreHost({
    gameId: 'g-real',
    buildId: 'bld-published',
    accountId,
    api,
    online: () => true,
    target,
    openOutbox: () => ScoresOutbox.open(accountId, dbName),
  });
  try {
    expect(await host.handle(submission)).toMatchObject({ submit: { status: 'pending' } });
    const [entry] = await outbox.pending();
    expect(entry?.attempts).toBe(1);
    expect(entry?.nextAttemptAt).toBeGreaterThan(entry!.createdAt);
    target.dispatchEvent(new Event('online'));
    await vi.waitFor(async () => expect(await outbox.pending()).toEqual([]));
    expect(api.post).toHaveBeenCalledTimes(2);
    expect(api.post.mock.calls[0]?.[2]).toEqual(api.post.mock.calls[1]?.[2]);
    await expect(
      host.handle({
        t: 'score.query',
        payload: { requestId: 's2', kind: 'best', board: 'high', scope: 'device' },
      }),
    ).resolves.toEqual({ ok: true, rows: [{ player: 'Mia', value: 500 }] });
    expect(api.get).toHaveBeenCalledWith(
      'g-real',
      accountId,
      { board: 'high', scope: 'mine', limit: 1 },
      expect.any(AbortSignal),
    );
  } finally {
    host.dispose();
    outbox.close();
    await deleteDB(dbName);
  }
});

it('retries a due score after an in-flight drain finishes sending another score', async () => {
  const dbName = 'ogm-scores-overlapping-retry-test';
  const outbox = await ScoresOutbox.open(accountId, dbName);
  const createdAt = Date.now();
  const gameId = 'g-real';
  const buildId = 'bld-published';
  const retryId = 'web_00000000000000000000000001';
  const slowId = 'web_00000000000000000000000002';
  await outbox.enqueue({
    gameId,
    body: { id: retryId, buildId, board: 'high', value: 500 },
    createdAt,
    attempts: 1,
    nextAttemptAt: createdAt + 1_000,
  });
  await outbox.enqueue({
    gameId,
    body: { id: slowId, buildId, board: 'high', value: 400 },
    createdAt: createdAt + 1,
    attempts: 0,
    nextAttemptAt: 0,
  });
  let completeSlow!: () => void;
  const slowSubmission = new Promise<void>((resolve) => {
    completeSlow = resolve;
  });
  const api = {
    post: vi.fn(async (_gameId: string, _accountId: string, body: { id: string }) => {
      if (body.id === slowId) await slowSubmission;
      return { id: body.id, status: 'accepted' as const, personalBest: false };
    }),
    get: vi.fn(),
  };
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(createdAt);
  const host = createWebScoreHost({
    gameId,
    buildId,
    accountId,
    api,
    online: () => true,
    target: new EventTarget(),
    openOutbox: () => ScoresOutbox.open(accountId, dbName),
  });
  try {
    await vi.waitFor(() => expect(api.post.mock.calls.map(([, , body]) => body.id)).toEqual([slowId]));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(api.post).toHaveBeenCalledTimes(1);
    completeSlow();
    await vi.waitFor(async () => expect(await outbox.pending()).toEqual([]));
    expect(api.post.mock.calls.map(([, , body]) => body.id)).toEqual([slowId, retryId]);
  } finally {
    completeSlow();
    host.dispose();
    vi.useRealTimers();
    outbox.close();
    await deleteDB(dbName);
  }
});

it('drains scores queued offline when reconnect happens during an in-flight drain', async () => {
  const dbName = 'ogm-scores-overlapping-reconnect-test';
  const target = new EventTarget();
  const outbox = await ScoresOutbox.open(accountId, dbName);
  const gameId = 'g-real';
  const buildId = 'bld-published';
  const slowId = 'web_00000000000000000000000002';
  await outbox.enqueue({
    gameId,
    body: { id: slowId, buildId, board: 'high', value: 400 },
    createdAt: Date.now(),
    attempts: 0,
    nextAttemptAt: 0,
  });
  let completeSlow!: () => void;
  const slowSubmission = new Promise<void>((resolve) => {
    completeSlow = resolve;
  });
  let online = true;
  const api = {
    post: vi.fn(async (_gameId: string, _accountId: string, body: { id: string }) => {
      if (body.id === slowId) await slowSubmission;
      return { id: body.id, status: 'accepted' as const, personalBest: false };
    }),
    get: vi.fn(),
  };
  const host = createWebScoreHost({
    gameId,
    buildId,
    accountId,
    api,
    online: () => online,
    target,
    openOutbox: () => ScoresOutbox.open(accountId, dbName),
  });
  try {
    await vi.waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
    online = false;
    const queued = await host.handle(submission);
    expect(queued.submit?.status).toBe('pending');
    online = true;
    target.dispatchEvent(new Event('online'));
    completeSlow();
    await vi.waitFor(async () => expect(await outbox.pending()).toEqual([]));
    expect(api.post.mock.calls.map(([, , body]) => body.id)).toEqual([slowId, queued.submit?.id]);
  } finally {
    completeSlow();
    host.dispose();
    outbox.close();
    await deleteDB(dbName);
  }
});
