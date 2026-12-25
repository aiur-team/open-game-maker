import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

import { PUBLISH_ACTOR } from '../../src/app/internal-auth.js';
import { archiveOf, builtFiles, completeRun, ids, jobState, REPO, TICKET, upload, world } from './fixtures.js';

// A shared checkout with two commits, the second containing the first, and the game bound to it.
function game() {
  const { deps, app } = world();
  const checkout = mkdtempSync(join(tmpdir(), 'ogm-late-'));
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', checkout, '-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args])
      .toString()
      .trim();
  git('init', '--quiet');
  const commit = (message: string) => {
    git('commit', '--quiet', '--allow-empty', '-m', message);
    return git('rev-parse', 'HEAD');
  };
  const older = commit('first task');
  const newer = commit('second task');
  const [owner, repo] = REPO.split('/');
  deps.sqlite
    .prepare("UPDATE games SET slug = 'late', github_owner = ?, github_repo = ?, github_path = '' WHERE id = ?")
    .run(owner, repo, ids.game);
  deps.db
    .insert(schema.gameDaemons)
    .values({
      slug: 'late',
      repo: REPO,
      checkoutPath: checkout,
      unit: 'fixture',
      envFile: '/fixture',
      port: 4101,
      status: 'running',
      createdAt: '2026-11-01T00:00:00Z',
    })
    .run();
  deps.db
    .update(schema.jobs)
    .set({ aiurRepo: REPO, aiurIssueNumber: Number(TICKET) })
    .run();
  completeRun(deps);
  return { deps, app, older, newer };
}

// The next task of the same game: the fixture's job runs again, its build already on the branch.
function nextTask(deps: ReturnType<typeof world>['deps'], creatorId: string = ids.user) {
  deps.db.update(schema.jobs).set({ state: 'running', creatorId }).where(eq(schema.jobs.id, ids.job)).run();
}

const send = (app: ReturnType<typeof world>['app'], sha: string) =>
  upload(app, archiveOf(builtFiles()), { 'x-gm-sha': sha });
const newest = (deps: ReturnType<typeof world>['deps']) =>
  deps.sqlite.prepare('SELECT latest_build_id AS id FROM branches WHERE id = ?').get(ids.main) as { id: string };

it('keeps the newer build when the build of an older commit arrives last, and ends that task as done', async () => {
  const { deps, app, older, newer } = game();
  const first = (await (await send(app, newer)).json()) as { buildId: string };
  nextTask(deps);
  const late = await send(app, older);
  expect(late.status).toBe(201);
  expect(await late.json()).toEqual({ state: 'done', buildId: first.buildId });
  expect(newest(deps).id).toBe(first.buildId);
  expect(deps.db.select().from(schema.builds).all()).toHaveLength(1);
  expect(jobState(deps)).toBe('done');
});

it('replaces the build when the commits arrive in order', async () => {
  const { deps, app, older, newer } = game();
  const first = (await (await send(app, older)).json()) as { buildId: string };
  nextTask(deps);
  const second = (await (await send(app, newer)).json()) as { buildId: string };
  expect(second.buildId).not.toBe(first.buildId);
  expect(newest(deps).id).toBe(second.buildId);
});

it('still builds an older commit that was published on purpose', async () => {
  const { deps, app, older, newer } = game();
  await send(app, newer);
  nextTask(deps, PUBLISH_ACTOR);
  const published = (await (await send(app, older)).json()) as { buildId: string };
  expect(newest(deps).id).toBe(published.buildId);
  expect(deps.db.select().from(schema.builds).all()).toHaveLength(2);
});
