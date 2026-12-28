import { expect, it, vi } from 'vitest';
import { schema } from '@ogm/db';
import { AiurHttpError } from '@ogm/aiur-client';
import { HttpError } from '../../src/app/errors.js';
import { createReadyReviewNotifier } from '../../src/review-rounds/ready-notifications.js';
import { failureReason } from '../../src/review-rounds/scan-failures.js';
import { GAME, NOW, seedDesignGame } from '../design-decisions/fixtures.js';
import { makeDeps } from '../helpers.js';

it('logs why a scan failed and waits longer before it scans that game again', async () => {
  const deps = makeDeps();
  seedDesignGame(deps);
  const log = vi.spyOn(deps, 'log').mockImplementation(() => {});
  let clock = Date.parse(NOW);
  let broken = true;
  const commands = vi.fn(async () => {
    if (broken) throw new Error('game_source_unavailable');
    return [];
  });
  const notify = createReadyReviewNotifier(deps, {
    commands,
    deliver: vi.fn(),
    raiseRounds: async () => false,
    now: () => new Date(clock),
  });
  const scans = async (seconds: number) => {
    const before = commands.mock.calls.length;
    for (let at = 0; at < seconds; at += 30) {
      await notify();
      clock += 30_000;
    }
    return commands.mock.calls.length - before;
  };
  const games = deps.db.select().from(schema.games).all().length;

  // Six hours of polls every 30 s: after the first few, one scan every 15 minutes.
  expect(await scans(6 * 3600)).toBeLessThanOrEqual(30 * games);
  expect(log).toHaveBeenCalledWith({
    event: 'review_ready_scan_error',
    gameId: GAME,
    error: 'Error',
    reason: 'game_source_unavailable',
  });
  broken = false;
  expect(await scans(15 * 60)).toBeGreaterThan(0);
  // Once it works again it is scanned on every poll.
  expect(await scans(300)).toBe(10 * games);
});

it('writes only fixed codes, never a name or a path', () => {
  expect(failureReason(new HttpError(404, 'daemon_not_found', 'No daemon for Secret Game'))).toBe(
    '404 daemon_not_found',
  );
  expect(failureReason(new AiurHttpError(503, 'SecretGame', '/home/someone/secret', 'private-daemon'))).toBe('503');
  expect(failureReason(new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } }))).toBe('ECONNREFUSED');
  expect(failureReason(new Error('ENOENT: no such file, open /home/someone/secret'))).toBe('unknown');
  expect(failureReason(undefined)).toBe('unknown');
});
