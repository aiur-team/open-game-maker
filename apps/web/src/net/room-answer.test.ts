import { MATCH_RUNNING_STATUS } from '@ogm/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '../lib/api/client';
import { joinRefusal, untilAnswered } from './room-answer';

describe('joinRefusal', () => {
  it.each([
    ['the API says that the room ended', new ApiError(410, { error: 'room_ended' }), 'ROOM_ENDED'],
    ['the room server no longer has the room', new Error('room "r1" not found'), 'ROOM_ENDED'],
    ['the API turns the player away', new ApiError(403, { error: 'forbidden' }), 'GRANT_INVALID'],
    ['the code is wrong', new ApiError(410, { error: 'invite_gone' }), 'GRANT_INVALID'],
    ['the room turns the player away', new Error('join failed: {"code":"ROOM_FULL","max":4}'), 'ROOM_FULL'],
  ])('is an answer when %s', (_case, error, code) => {
    expect(joinRefusal(error)).toMatchObject({ code });
  });

  it.each([
    ['there is no network', new TypeError('Load failed')],
    ['the API is down', new ApiError(502, '<html>')],
    ['the API is busy', new ApiError(429, { error: 'rate_limited' })],
    ['a proxy cannot reach the room server', Object.assign(new Error(''), { code: 522 })],
    ['nobody can read it', new Error('request with secret-grant failed')],
  ])('is no answer when %s', (_case, error) => {
    expect(joinRefusal(error)).toBeUndefined();
  });
});

describe('untilAnswered', () => {
  const offline = () => Promise.reject(new TypeError('Load failed'));
  const always = () => true;

  beforeEach(() => vi.useFakeTimers({ now: 0 }));
  afterEach(() => vi.useRealTimers());

  it('tries again for as long as nobody answers, and never more often than every four seconds later on', async () => {
    const tries: number[] = [];
    const join = vi.fn(() => {
      tries.push(Date.now());
      return tries.length < 8 ? offline() : Promise.resolve('room');
    });
    const answer = untilAnswered(join, always);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await answer).toEqual({ joined: 'room' });
    expect(tries).toEqual([0, 0, 500, 1_500, 3_500, 7_500, 11_500, 15_500]);
  });

  it.each([
    ['the network is back', () => window.dispatchEvent(new Event('online'))],
    ['the player looks at the page again', () => document.dispatchEvent(new Event('visibilitychange'))],
  ])('tries at once when %s', async (_case, happens) => {
    const join = vi.fn(offline);
    void untilAnswered(join, always);
    await vi.advanceTimersByTimeAsync(8_000);
    const before = join.mock.calls.length;
    happens();
    await vi.advanceTimersByTimeAsync(0);
    expect(join).toHaveBeenCalledTimes(before + 1);
  });

  it('stops with the refusal, and when the join is no longer wanted', async () => {
    const full = vi.fn(() => Promise.reject(new Error('{"code":"ROOM_FULL","max":2}')));
    expect(await untilAnswered(full, always)).toEqual({ refused: { code: 'ROOM_FULL', max: 2 } });
    expect(full).toHaveBeenCalledOnce();

    let wanted = true;
    const join = vi.fn(offline);
    const answer = untilAnswered(join, () => wanted);
    await vi.advanceTimersByTimeAsync(600);
    wanted = false;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await answer).toBeUndefined();
    expect(join).toHaveBeenCalledTimes(3);
  });

  it('replaces an expired grant once', async () => {
    const join = vi.fn(() => Promise.reject(new Error('{"code":"GRANT_EXPIRED"}')));
    expect(await untilAnswered(join, always)).toEqual({ refused: { code: 'GRANT_EXPIRED' } });
    expect(join.mock.calls).toEqual([[0], [1]]);
  });

  describe('while a match runs that lets nobody new in', () => {
    const refusal = (body: string, code?: number) => Object.assign(new Error(body), { code });
    const running = refusal('{"code":"ROOM_FULL","max":4}', MATCH_RUNNING_STATUS);

    it('asks again every two seconds until it is over, with the grant it has', async () => {
      const asked: [number, number][] = [];
      const join = vi.fn((tries: number) => {
        asked.push([Date.now(), tries]);
        return asked.length < 4 ? Promise.reject(running) : Promise.resolve('room');
      });
      const onMatch = vi.fn();
      const answer = untilAnswered(join, always, onMatch);
      await vi.advanceTimersByTimeAsync(6_000);
      expect(await answer).toEqual({ joined: 'room' });
      expect(asked).toEqual([0, 2_000, 4_000, 6_000].map((at) => [at, 0]));
      expect(onMatch).toHaveBeenCalledTimes(3);
    });

    it('replaces a grant that expired in the meantime, and still hears a refusal', async () => {
      const join = vi
        .fn<(tries: number) => Promise<string>>()
        .mockRejectedValueOnce(running)
        .mockRejectedValueOnce(refusal('{"code":"GRANT_EXPIRED"}', 401))
        .mockRejectedValueOnce(running)
        .mockRejectedValueOnce(refusal('{"code":"ROOM_FULL","max":4}', 429));
      const answer = untilAnswered(join, always);
      await vi.advanceTimersByTimeAsync(4_000);
      expect(await answer).toEqual({ refused: { code: 'ROOM_FULL', max: 4 } });
      expect(join.mock.calls).toEqual([[0], [0], [1], [0]]);
    });

    it('says nothing to a player who has gone, or when only a proxy answered', async () => {
      const onMatch = vi.fn();
      let wanted = true;
      const left = untilAnswered(
        () => {
          wanted = false;
          return Promise.reject(running);
        },
        () => wanted,
        onMatch,
      );
      await vi.advanceTimersByTimeAsync(2_000);
      expect(await left).toBeUndefined();

      const proxy = vi.fn(() => Promise.reject(refusal('Too Early', MATCH_RUNNING_STATUS)));
      void untilAnswered(proxy, always, onMatch);
      await vi.advanceTimersByTimeAsync(500);
      expect(proxy).toHaveBeenCalledTimes(3);
      expect(onMatch).not.toHaveBeenCalled();
    });
  });
});
