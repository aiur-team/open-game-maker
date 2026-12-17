import { expect, it, vi } from 'vitest';
import type { AiurClient } from '@ogm/aiur-client';
import { eq } from 'drizzle-orm';
import { schema } from '@ogm/db';
import { createReviewSync } from '../../src/review-rounds/runner.js';
import * as monitor from '../../src/review-rounds/monitor.js';
import { reconcileStale } from '../../src/review-rounds/heartbeat.js';
import { answerRound, getRound, postRound } from '../../src/review-rounds/store.js';
import { GAME, seedDesignGame } from '../design-decisions/fixtures.js';
import { makeDeps } from '../helpers.js';

it('dispatches a needs-work verdict once and records the worker session after its queue drains', async () => {
  const deps = makeDeps();
  seedDesignGame(deps);
  deps.db.update(schema.games).set({ githubOwner: 'owner', githubRepo: 'repo' }).where(eq(schema.games.id, GAME)).run();
  postRound(deps.db, {
    id: 'round',
    gameId: GAME,
    track: 'art',
    phase: 'concept',
    category: 'art',
    round: 1,
    ticket: '42',
    sha: 'a'.repeat(40),
    media: '[]',
    postedAt: '2026-01-01T00:00:00Z',
  });
  answerRound(deps.db, GAME, 'round', {
    verdict: 'needs_work',
    notes: '  Fix it\nexactly.  ',
    source: 'preview',
    at: '2026-01-01T01:00:00Z',
  });
  let message: string | null = null;
  const rework = vi.fn(async (_ticket: string, reason: string) => {
    message = reason;
  });
  const client = {
    rework,
    ticketTranscript: async () => ({ events: message ? [{ body: message, turn_id: null }] : [], nextCursor: null }),
    issue: async () =>
      message
        ? {
            status: 'running',
            running: { session_id: 'run-1', started_at: '2026-01-01T01:00:01Z' },
            queue: { depth: 0 },
          }
        : { status: 'idle', running: null, queue: { depth: 0 } },
  } as unknown as AiurClient;
  const setFidelity = vi.fn();
  const held = vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false);
  const sync = createReviewSync({
    db: deps.db,
    issues: {
      held,
      legacyStarted: vi.fn(),
      integrated: vi.fn(),
      setFidelity,
      close: vi.fn(),
      cancel: vi.fn(),
    },
    clientForGame: async () => client,
    log: () => {},
    now: () => Date.parse('2026-01-01T01:01:00Z'),
  });
  await sync();
  expect(rework).not.toHaveBeenCalled();
  expect(getRound(deps.db, GAME, 'round')?.consumedByRun).toBeNull();
  await sync();
  await sync();
  expect(rework).toHaveBeenCalledOnce();
  expect(setFidelity).not.toHaveBeenCalled();
  expect(message).toBe(
    '<!-- gm-review-verdict:round -->\n  Fix it\nexactly.  \nReview round: round\nRe-review: required. Implement the changes and post a new review round.\n<!-- gm-review-end -->',
  );
  expect(getRound(deps.db, GAME, 'round')?.consumedByRun).toBe('run-1');
});

it('backs off owner inspections without stopping the review sync', async () => {
  const deps = makeDeps();
  const inspect = vi.spyOn(monitor, 'inspectReviewOwners').mockResolvedValue();
  let now = 0;
  const sync = createReviewSync({
    db: deps.db,
    issues: {
      held: vi.fn(),
      legacyStarted: vi.fn(),
      integrated: vi.fn(),
      setFidelity: vi.fn(),
      close: vi.fn(),
      cancel: vi.fn(),
    },
    clientForGame: async () => ({}) as AiurClient,
    log: () => {},
    now: () => now,
  });
  try {
    await sync();
    now = 5_000;
    await sync();
    now = 29_999;
    await sync();
    expect(inspect).toHaveBeenCalledOnce();
    expect(reconcileStale(deps.db, now, 1_000)).toBe(false);
    now = 30_000;
    await sync();
    expect(inspect).toHaveBeenCalledTimes(2);
    now = 25_000;
    await sync();
    expect(inspect).toHaveBeenCalledTimes(3);
  } finally {
    inspect.mockRestore();
  }
});
