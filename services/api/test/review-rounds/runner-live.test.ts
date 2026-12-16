import { eq } from 'drizzle-orm';
import { schema } from '@ogm/db';
import type { AiurClient } from '@ogm/aiur-client';
import { expect, it, vi } from 'vitest';
import { createReviewSync } from '../../src/review-rounds/runner.js';
import { answerRound, postRound } from '../../src/review-rounds/store.js';
import { GAME, seedDesignGame } from '../design-decisions/fixtures.js';
import { makeDeps } from '../helpers.js';

const fixtures = vi.hoisted(() => ({ checkoutError: '', liveWorkspace: '/granted-workspace' as string | null }));

vi.mock('../../src/previews/live-workspace.js', () => ({ grantedLiveWorkspace: async () => fixtures.liveWorkspace }));
vi.mock('../../src/review-rounds/tracks.js', () => ({
  reviewCheckout: async (root: string) => {
    if (fixtures.checkoutError) throw new Error(fixtures.checkoutError);
    return root;
  },
  listTracks: async (root: string) => {
    if (root !== '/granted-workspace') throw new Error('wrong workspace');
    return [{ id: 'art', category: 'art', phases: [{ id: 'concept', ticket: '42', template: 'art' }] }];
  },
}));

it('reconciles a live verdict without a registered daemon', async () => {
  fixtures.checkoutError = '';
  fixtures.liveWorkspace = '/granted-workspace';
  const deps = makeDeps();
  seedDesignGame(deps);
  deps.db
    .update(schema.games)
    .set({ slug: 'fixture', githubPath: 'games/fixture', githubOwner: 'owner', githubRepo: 'repo' })
    .where(eq(schema.games.id, GAME))
    .run();
  postRound(deps.db, {
    id: 'r',
    gameId: GAME,
    track: 'art',
    phase: 'concept',
    category: 'art',
    round: 1,
    ticket: '42',
    sha: 'a'.repeat(40),
    media: JSON.stringify([{ kind: 'build', ref: 'live-r' }]),
    postedAt: '2026-01-01T00:00:00Z',
  });
  answerRound(deps.db, GAME, 'r', { verdict: 'kill', notes: null, source: 'command', at: '2026-01-01T01:00:00Z' });
  const issues = {
    held: vi.fn().mockResolvedValue(false),
    legacyStarted: vi.fn(),
    integrated: vi.fn(),
    setFidelity: vi.fn(),
    ensureFollowup: vi.fn(),
    close: vi.fn(),
    cancel: vi.fn(),
    merged: vi.fn(),
  };
  const client = { issue: async () => ({ status: 'idle', idle: { state: 'in-progress' } }) } as unknown as AiurClient;
  const log = vi.fn();
  await createReviewSync({ db: deps.db, issues, clientForGame: async () => client, log })();
  expect(log).not.toHaveBeenCalledWith(expect.objectContaining({ event: 'review_round_sync_error' }));
  expect(issues.cancel).toHaveBeenCalledOnce();
});

it.each([
  ['kill', '/granted-workspace'],
  ['approved', '/granted-workspace'],
  ['kill', null],
  ['approved', null],
] as const)(
  'reconciles a %s live verdict with workspace %s and an absent fleet checkout',
  async (verdict, workspace) => {
    fixtures.liveWorkspace = workspace;
    fixtures.checkoutError = 'review_checkout_invalid';
    const deps = makeDeps();
    seedDesignGame(deps);
    deps.db
      .update(schema.games)
      .set({ slug: 'fixture', githubPath: 'games/fixture', githubOwner: 'owner', githubRepo: 'repo' })
      .where(eq(schema.games.id, GAME))
      .run();
    deps.db
      .insert(schema.gameDaemons)
      .values({
        slug: 'fixture',
        repo: 'owner/repo',
        checkoutPath: '/fleet',
        unit: 'fixture',
        envFile: '/fixture',
        port: 23456,
        status: 'running',
        createdAt: '2026-01-01T00:00:00Z',
      })
      .run();
    postRound(deps.db, {
      id: 'r',
      gameId: GAME,
      track: 'art',
      phase: 'concept',
      category: 'art',
      round: 1,
      ticket: '42',
      sha: 'a'.repeat(40),
      media: JSON.stringify([{ kind: 'build', ref: 'live-r' }]),
      postedAt: '2026-01-01T00:00:00Z',
    });
    if (!workspace) {
      deps.db
        .insert(schema.appMeta)
        .values({
          key: 'review:track:r',
          value: JSON.stringify({
            id: 'art',
            category: 'art',
            phases: [{ id: 'concept', ticket: '42', template: 'art' }],
          }),
        })
        .run();
    }
    answerRound(deps.db, GAME, 'r', { verdict, notes: null, source: 'command', at: '2026-01-01T01:00:00Z' });
    const issues = {
      held: vi.fn().mockResolvedValue(false),
      legacyStarted: vi.fn(),
      integrated: vi.fn(),
      setFidelity: vi.fn(),
      ensureFollowup: vi.fn(),
      close: vi.fn(),
      cancel: vi.fn(),
      merged: vi.fn(),
    };
    const client = { issue: async () => ({ status: 'idle', idle: { state: 'in-progress' } }) } as unknown as AiurClient;
    const log = vi.fn();
    const sync = createReviewSync({ db: deps.db, issues, clientForGame: async () => client, log });
    await sync();
    expect(
      deps.db.select().from(schema.reviewDispatchIntents).where(eq(schema.reviewDispatchIntents.roundId, 'r')).get(),
    ).toBeUndefined();
    expect(issues.cancel).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ event: 'review_round_sync_error', roundId: 'r' }));

    fixtures.checkoutError = 'review_checkout_missing';
    log.mockClear();
    await sync();
    const intent = deps.db
      .select()
      .from(schema.reviewDispatchIntents)
      .where(eq(schema.reviewDispatchIntents.roundId, 'r'))
      .get();
    expect(intent?.state).toBe('consumed');
    expect(issues.cancel.mock.calls.length).toBe(verdict === 'kill' ? 1 : 0);
    expect(log).not.toHaveBeenCalledWith(expect.objectContaining({ event: 'review_round_sync_error', roundId: 'r' }));
  },
);
