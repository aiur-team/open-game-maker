import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { schema } from '@ogm/db';
import { expect, vi } from 'vitest';

import { ensureMainBranch } from '../src/design/store.js';
import type { TurnaroundStageEvent } from '../src/qa/edit-turnaround.js';
import type { GitHubRequest, GmRun } from '../src/review-rounds/promotion.js';
import { postRound } from '../src/review-rounds/store.js';
import { makeDeps } from './helpers.js';

// The world of an approved creator edit on its way to players, with fakes for GitHub and gm.

export const owner = 'u_33260000-0000-4000-8000-000000000001';
export const gameId = 'g_33260000-0000-4000-8000-000000000002';
export const now = '2026-12-20T05:00:00.000Z';
export const sha = 'a'.repeat(40);

export const nobody = async () => 'nobody' as const;

export function setup() {
  const deps = makeDeps();
  deps.db
    .insert(schema.games)
    .values({
      id: gameId,
      ownerId: owner,
      title: 'Demo',
      slug: 'demo',
      visibility: 'listed',
      repoVisibility: 'private',
      githubOwner: 'example',
      githubRepo: 'games',
      githubPath: 'games/demo',
      createdAt: now,
    })
    .run();
  const events: TurnaroundStageEvent[] = [];
  deps.events.on('turnaround.stage', (event) => events.push(event));
  return { deps, events };
}

export function approvedRound(deps: ReturnType<typeof makeDeps>, ticket: string) {
  const id = `round-${ticket}`;
  postRound(deps.db, {
    id,
    gameId,
    track: `creator-edit-${ticket}`,
    phase: 'mock',
    category: 'art',
    round: 1,
    ticket,
    sha,
    media: JSON.stringify([{ kind: 'build', ref: `live-${id}` }]),
    postedAt: now,
    verdict: 'approved',
    verdictAt: now,
    verdictSource: 'preview',
  });
  return deps.db
    .select()
    .from(schema.reviewRounds)
    .all()
    .find((row) => row.id === id)!;
}

export function seedRelease(deps: ReturnType<typeof makeDeps>, buildId: string, verified: boolean) {
  const main = ensureMainBranch(deps.sqlite, gameId, { id: 'b_01ARZ3NDEKTSV4RRFFQ69G5FAV', now: new Date(now) });
  deps.db
    .insert(schema.builds)
    .values({
      id: buildId,
      gameId,
      branchId: main.id,
      gitSha: 'm'.repeat(40),
      sdkVersion: '1.0.0',
      saveSchemaVersion: 1,
      achievementCatalogHash: 'b'.repeat(64),
      status: 'tested',
      artifact: 'present',
      artifactPath: `/artifacts/${buildId}`,
      createdAt: now,
    })
    .run();
  deps.db
    .insert(schema.overrideSnapshots)
    .values({
      id: `snap_${buildId}`,
      gameId,
      branchId: main.id,
      buildId,
      headRev: 0,
      sha256: '1'.repeat(64),
      entriesJson: '[]',
      entityOpsJson: '[]',
      createdAt: now,
    })
    .run();
  deps.db
    .insert(schema.releases)
    .values({
      id: `rel_${buildId}`,
      gameId,
      seq: 1,
      version: '1.1.0',
      buildId,
      snapshotId: `snap_${buildId}`,
      gitTag: `gm/${gameId}/v1.1.0`,
      kind: 'publish',
      changelogJson: JSON.stringify({ summary: 'Wider road', items: [] }),
      publishedBy: owner,
      publishedAt: now,
    })
    .run();
  if (!verified) return;
  mkdirSync(join(deps.config.gamesRoot, gameId, buildId), { recursive: true });
  writeFileSync(join(deps.config.gamesRoot, gameId, buildId, '.ogm-cdn-manifest'), `${'d'.repeat(64)}.json\n`);
}

/** A game repository with one draft PR for each ticket, green and free of holds unless a test says otherwise. */
export function fakeGitHub(state: { labels?: string[]; required?: string | null } = {}) {
  const ready = new Set<string>();
  const merged = new Set<string>();
  const issues: { title: string; body: string }[] = [];
  const comments: string[] = [];
  const github = vi.fn<GitHubRequest>(async (method, path, body) => {
    const pull = /\/pulls\?.*aiur%2F(\d+)/u.exec(path)?.[1];
    if (method === 'GET' && pull)
      return [{ number: Number(pull) + 100, state: 'open', draft: true, node_id: `PR_${pull}`, merged_at: null }];
    const merging = /\/pulls\/(\d+)\/merge$/u.exec(path)?.[1];
    if (method === 'PUT' && merging) {
      expect(body).toEqual({ sha, merge_method: 'merge' });
      merged.add(merging);
      return { merged: true };
    }
    const number = /\/pulls\/(\d+)$/u.exec(path)?.[1];
    if (method === 'GET' && number) {
      const isMerged = merged.has(number);
      return {
        number: Number(number),
        state: isMerged ? 'closed' : 'open',
        draft: !ready.has(`PR_${Number(number) - 100}`),
        node_id: `PR_${Number(number) - 100}`,
        head: { sha },
        base: { ref: 'main' },
        mergeable: true,
        labels: [],
        merged_at: isMerged ? '2026-12-20T05:02:00.000Z' : null,
        merge_commit_sha: isMerged ? 'c'.repeat(40) : null,
      };
    }
    if (method === 'GET' && path.includes('/files?')) return [{ filename: 'games/demo/src/game.ts' }];
    if (method === 'GET' && path.includes('/check-runs')) {
      const conclusion = state.required === undefined ? 'success' : state.required;
      return {
        check_runs: [
          { id: 1, name: 'required', status: conclusion ? 'completed' : 'in_progress', conclusion },
          { id: 2, name: 'ogm/boundary', status: 'completed', conclusion: 'success' },
        ],
      };
    }
    if (method === 'POST' && path === '/graphql') {
      ready.add((body as { variables: { id: string } }).variables.id);
      return { data: {} };
    }
    if (method === 'POST' && path.endsWith('/issues')) {
      issues.push(body as { title: string; body: string });
      return { number: 900 + issues.length };
    }
    if (method === 'GET' && /\/issues\/\d+$/u.test(path))
      return { state: 'open', labels: (state.labels ?? []).map((name) => ({ name })) };
    if (method === 'POST' && path.endsWith('/comments')) {
      comments.push((body as { body: string }).body);
      return {};
    }
    throw new Error(`unexpected ${method} ${path}`);
  });
  return { github, ready, merged, issues, comments };
}

export function fakeGm(publish: { code: number; buildId: string }) {
  return vi.fn<GmRun>(async (args) =>
    args[0] === 'publish'
      ? { code: publish.code, stdout: `${JSON.stringify({ state: 'done', buildId: publish.buildId })}\n` }
      : { code: 0, stdout: '{}\n' },
  );
}
