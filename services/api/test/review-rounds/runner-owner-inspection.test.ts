import { eq } from 'drizzle-orm';
import { schema } from '@ogm/db';
import type { AiurClient } from '@ogm/aiur-client';
import { expect, it, vi } from 'vitest';
import { createReviewSync } from '../../src/review-rounds/runner.js';
import { answerRound, postRound } from '../../src/review-rounds/store.js';
import { GAME, seedDesignGame } from '../design-decisions/fixtures.js';
import { makeDeps } from '../helpers.js';

const fixtures = vi.hoisted(() => ({
  tracks: [{ id: 'art', category: 'art', phases: [{ id: 'concept', ticket: '42', template: 'art' }] }],
  liveWorkspace: null as string | null,
  rejectFleetRoot: false,
}));
vi.mock('../../src/previews/live-workspace.js', () => ({ grantedLiveWorkspace: async () => fixtures.liveWorkspace }));
vi.mock('../../src/review-rounds/tracks.js', () => ({
  reviewCheckout: async (root: string, ticket: string, repo: string) => `${root}/workspaces/${repo}/${ticket}`,
  listTracks: async (root: string) => {
    if (root === fixtures.liveWorkspace) return fixtures.tracks.slice(0, 1);
    if (root === '/fixture' && fixtures.rejectFleetRoot) throw new Error('fleet root is not a checkout');
    return fixtures.tracks;
  },
}));

it.each([
  ['missing', null],
  ['stale', '/live-workspace'],
])('seeds newly shared owners before killing a live review with a %s workspace', async (_label, workspace) => {
  fixtures.tracks.splice(1);
  fixtures.liveWorkspace = workspace;
  fixtures.rejectFleetRoot = false;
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
      checkoutPath: '/fixture',
      unit: 'fixture',
      envFile: '/fixture',
      port: 23456,
      status: 'running',
      createdAt: '2026-01-01T00:00:00Z',
    })
    .run();
  const issues = {
    held: vi.fn(),
    legacyStarted: vi.fn(),
    integrated: vi.fn(),
    setFidelity: vi.fn(),
    close: vi.fn(),
    cancel: vi.fn(),
  };
  const client = { issue: async () => ({ status: 'idle', idle: { state: 'in-progress' } }) } as unknown as AiurClient;
  let now = 0;
  const log = vi.fn();
  const sync = createReviewSync({ db: deps.db, issues, clientForGame: async () => client, log, now: () => now });

  await sync();
  fixtures.tracks.push({ id: 'sound', category: 'sound', phases: [{ id: 'cue', ticket: '42', template: 'sound' }] });
  now = 5_000;
  await sync();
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
  deps.db
    .insert(schema.appMeta)
    .values({ key: 'review:track:r', value: JSON.stringify(fixtures.tracks[0]) })
    .run();
  answerRound(deps.db, GAME, 'r', { verdict: 'kill', notes: null, source: 'command', at: '2026-01-01T01:00:00Z' });
  now = 10_000;
  fixtures.rejectFleetRoot = true;
  await sync();
  expect(issues.cancel).not.toHaveBeenCalled();
  expect(deps.db.select().from(schema.reviewPhaseOwners).all()).toEqual(
    expect.arrayContaining([expect.objectContaining({ gameId: GAME, track: 'sound', ticket: '42' })]),
  );
  expect(log).toHaveBeenCalledWith(expect.objectContaining({ event: 'review_round_sync_error', roundId: 'r' }));
});
