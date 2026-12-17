import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

import operatorRoutes, { prefix } from '../../src/operator/routes.js';
import { createReviewProofReader } from '../../src/review-rounds/github.js';
import { answerRound, postRound } from '../../src/review-rounds/store.js';
import { ids, world } from '../builds/fixtures.js';
import { INTERNAL_TOKEN } from '../helpers.js';

function operator() {
  const fixture = world();
  fixture.app.route(prefix, operatorRoutes);
  return fixture;
}

it('fetches a remote-only review commit and reports an unknown commit', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ogm-close-fetch-'));
  const remote = join(root, 'remote');
  const checkout = join(root, 'checkout');
  try {
    mkdirSync(remote);
    const git = (dir: string, ...args: string[]) =>
      execFileSync('git', ['-C', dir, '-c', 'user.name=test', '-c', 'user.email=test@example.test', ...args])
        .toString()
        .trim();
    git(remote, 'init', '-q');
    git(remote, 'commit', '--allow-empty', '-qm', 'initial');
    execFileSync('git', ['clone', '-q', remote, checkout]);
    mkdirSync(join(remote, 'games/castle-game/review/tracks'), { recursive: true });
    writeFileSync(
      join(remote, 'games/castle-game/review/tracks/art.json'),
      JSON.stringify({ id: 'art', category: 'art', phases: [{ id: 'concept', ticket: '42', template: 'art' }] }),
    );
    git(remote, 'add', 'games');
    git(remote, 'commit', '-qm', 'track');
    const sha = git(remote, 'rev-parse', 'HEAD');
    const { app, deps } = operator();
    deps.db
      .update(schema.games)
      .set({ githubOwner: 'owner', githubRepo: 'repo' })
      .where(eq(schema.games.id, ids.game))
      .run();
    deps.db
      .insert(schema.gameDaemons)
      .values({
        slug: 'castle-game',
        repo: 'owner/repo',
        checkoutPath: checkout,
        unit: 'fixture',
        envFile: '/fixture',
        port: 23456,
        status: 'running',
        createdAt: '2026-01-01T00:00:00Z',
      })
      .run();
    const request = (revision: string) =>
      app.request(`${prefix}/games/castle-game/review-close/42?sha=${revision}`, {
        headers: { 'x-ogm-internal': INTERNAL_TOKEN },
      });
    const fetched = await request(sha);
    expect(fetched.status).toBe(200);
    expect(await fetched.json()).toEqual({ allowed: false });
    const unknown = await request('f'.repeat(40));
    expect(unknown.status).toBe(409);
    expect(await unknown.json()).toEqual({ error: 'unknown_commit' });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('allows host closure only after an owned phase is approved', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ogm-close-gate-'));
  try {
    const git = (...args: string[]) =>
      execFileSync('git', ['-C', root, '-c', 'user.name=test', '-c', 'user.email=test@example.test', ...args])
        .toString()
        .trim();
    git('init', '-q');
    mkdirSync(join(root, 'games/castle-game/review/tracks'), { recursive: true });
    writeFileSync(
      join(root, 'games/castle-game/review/tracks/art.json'),
      JSON.stringify({ id: 'art', category: 'art', phases: [{ id: 'concept', ticket: '42', template: 'art' }] }),
    );
    git('add', 'games');
    git('commit', '-qm', 'track');
    const sha = git('rev-parse', 'HEAD');
    const { app, deps } = operator();
    deps.db
      .update(schema.games)
      .set({ githubOwner: 'owner', githubRepo: 'repo' })
      .where(eq(schema.games.id, ids.game))
      .run();
    deps.db
      .insert(schema.gameDaemons)
      .values({
        slug: 'castle-game',
        repo: 'owner/repo',
        checkoutPath: root,
        unit: 'fixture',
        envFile: '/fixture',
        port: 23456,
        status: 'running',
        createdAt: '2026-01-01T00:00:00Z',
      })
      .run();
    const request = (ticket = '42') =>
      app.request(`${prefix}/games/castle-game/review-close/${ticket}?sha=${sha}`, {
        headers: { 'x-ogm-internal': INTERNAL_TOKEN },
      });
    expect(await (await request()).json()).toEqual({ allowed: false });
    postRound(deps.db, {
      id: 'r',
      gameId: ids.game,
      track: 'art',
      phase: 'concept',
      category: 'art',
      round: 1,
      ticket: '42',
      sha,
      media: '[]',
      postedAt: '2026-01-01T00:00:00Z',
    });
    answerRound(deps.db, ids.game, 'r', {
      verdict: 'approved',
      notes: null,
      source: 'preview',
      at: '2026-01-01T01:00:00Z',
    });
    expect(await (await request()).json()).toEqual({ allowed: false });
    deps.db
      .insert(schema.reviewDispatchIntents)
      .values({ roundId: 'r', ticket: '42', state: 'consumed', createdAt: '2026-01-01' })
      .run();
    deps.registry.reviewProofRequired = async () => false;
    expect(await (await request()).json()).toEqual({ allowed: true });
    deps.registry.reviewProofRequired = createReviewProofReader('fixture', async (url) => {
      expect(String(url)).toMatch(/^https:\/\/api\.github\.com\/repos\/owner\/repo\/issues\/4[23]$/u);
      return Response.json({ body: 'Real-path proof required: Record the real acceptance journey.' });
    });
    expect(await (await request()).json()).toEqual({ allowed: false, proofRequired: true });
    expect(await (await request('43')).json()).toEqual({ allowed: false, proofRequired: true });
    deps.registry.reviewProofRequired = async () => {
      throw new Error('tracker unavailable');
    };
    expect((await request()).status).toBe(503);
    writeFileSync(
      join(root, 'games/castle-game/review/tracks/sound.json'),
      JSON.stringify({ id: 'sound', category: 'sound', phases: [{ id: 'cue', ticket: '42', template: 'sound' }] }),
    );
    git('add', 'games');
    git('commit', '-qm', 'add sound track');
    expect(await (await request()).json()).toEqual({ allowed: false });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
