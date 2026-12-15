import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { daemonPaths } from '@ogm/builder';
import type { AiurClient } from '@ogm/aiur-client';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

const fixtures = vi.hoisted(() => ({ home: '', workspace: '' }));
vi.mock('node:os', async (original) => ({
  ...(await original<typeof import('node:os')>()),
  homedir: () => fixtures.home,
}));
vi.mock('../../src/previews/live-workspace.js', () => ({ grantedLiveWorkspace: async () => fixtures.workspace }));

import { createReviewSync } from '../../src/review-rounds/runner.js';
import { answerRound, postRound } from '../../src/review-rounds/store.js';
import { GAME, seedDesignGame } from '../design-decisions/fixtures.js';
import { makeDeps } from '../helpers.js';

it('distinguishes managed fleet and registered nested roots before reconciling a live verdict', async () => {
  const home = mkdtempSync(join(tmpdir(), 'review-fleet-home-'));
  try {
    fixtures.home = home;
    execFileSync('git', ['init', '-q', home]);
    const workspace = join(home, 'live');
    mkdirSync(workspace);
    execFileSync('git', ['init', '-q', workspace]);
    const git = (...args: string[]) =>
      execFileSync('git', ['-C', workspace, '-c', 'user.name=test', '-c', 'user.email=test@example.test', ...args], {
        encoding: 'utf8',
      }).trim();
    const tracks = join(workspace, 'games', 'fixture', 'review', 'tracks');
    mkdirSync(tracks, { recursive: true });
    writeFileSync(
      join(tracks, 'art.json'),
      JSON.stringify({ id: 'art', category: 'art', phases: [{ id: 'concept', ticket: '42', template: 'art' }] }),
    );
    git('add', 'games');
    git('commit', '-qm', 'track');
    const sha = git('rev-parse', 'HEAD');
    fixtures.workspace = workspace;

    for (const managed of [false, true]) {
      const checkoutPath = managed ? daemonPaths(home, 'fixture').dir : join(home, 'registered');
      mkdirSync(join(checkoutPath, 'workspaces'), { recursive: true });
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
          checkoutPath,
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
        sha,
        media: JSON.stringify([{ kind: 'build', ref: 'live-r' }]),
        postedAt: '2026-01-01T00:00:00Z',
      });
      answerRound(deps.db, GAME, 'r', { verdict: 'kill', notes: null, source: 'command', at: '2026-01-01T01:00:00Z' });
      const issues = {
        held: vi.fn(),
        legacyStarted: vi.fn(),
        integrated: vi.fn(),
        setFidelity: vi.fn(),
        close: vi.fn(),
        cancel: vi.fn(),
      };
      const client = {
        issue: async () => ({ status: 'idle', idle: { state: 'in-progress' } }),
      } as unknown as AiurClient;
      await createReviewSync({ db: deps.db, issues, clientForGame: async () => client, log: () => {} })();
      expect(issues.cancel.mock.calls.length).toBe(managed ? 1 : 0);
      const intent = deps.db
        .select()
        .from(schema.reviewDispatchIntents)
        .where(eq(schema.reviewDispatchIntents.roundId, 'r'))
        .get();
      expect(intent?.state).toBe(managed ? 'consumed' : undefined);
    }
  } finally {
    fixtures.home = '';
    fixtures.workspace = '';
    rmSync(home, { recursive: true, force: true });
  }
});
