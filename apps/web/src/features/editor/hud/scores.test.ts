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
