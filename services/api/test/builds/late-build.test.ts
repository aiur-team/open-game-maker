import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

import { listSince } from '../../src/build-chat/store.js';
import { createFirstPlayableNotifier } from '../../src/builds/first-playable-notifications.js';
import { sweepBuilds } from '../../src/builds/publish.js';
import jobRoutes, { prefix as jobsPrefix } from '../../src/jobs/routes.js';
import operatorRoutes, { prefix as operatorPrefix } from '../../src/operator/routes.js';
import { asUser, INTERNAL_TOKEN } from '../helpers.js';
import { archiveOf, builtFiles, ids, REPO, TICKET, upload, world } from './fixtures.js';

type Deps = ReturnType<typeof world>['deps'];
type App = ReturnType<typeof world>['app'];

// Tasks are numbered from 13; the second one brings the late build.
const LATE_TICKET = '14';

function repository(checkout: string) {
  mkdirSync(checkout, { recursive: true });
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', checkout, '-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args])
      .toString()
      .trim();
  git('init', '--quiet');
  const commit = (message: string) => {
    writeFileSync(join(checkout, 'task.txt'), message);
    git('add', 'task.txt');
    git('commit', '--quiet', '-m', message);
    return git('rev-parse', 'HEAD');
  };
  return { git, commit };
}

function addDaemon(deps: Deps, slug: string, repo: string, checkoutPath: string, port: number) {
  const createdAt = '2026-11-01T00:00:00Z';
  deps.db
    .insert(schema.gameDaemons)
    .values({ slug, repo, checkoutPath, unit: slug, envFile: '/fixture', port, status: 'running', createdAt })
    .run();
}

// A game bound to a repository with two commits, the second containing the first. `own` keeps the checkout where a
// game's own daemon has it (one per ticket, here the late task's); otherwise the daemon points at one shared checkout.
function game({ own = false } = {}) {
  const { deps, app } = world();
  app.route(jobsPrefix, jobRoutes);
  app.route(operatorPrefix, operatorRoutes);
  const root = mkdtempSync(join(tmpdir(), 'ogm-late-'));
  const repo = repository(own ? join(root, 'workspaces', ...REPO.split('/'), LATE_TICKET) : root);
  const older = repo.commit('first task');
  const newer = repo.commit('second task');
  const [owner, name] = REPO.split('/');
  deps.sqlite
    .prepare("UPDATE games SET slug = 'late', github_owner = ?, github_repo = ?, github_path = '' WHERE id = ?")
    .run(owner, name, ids.game);
  addDaemon(deps, 'late', REPO, root, 4101);
  return { deps, app, older, newer, repo };
}

// Another merged task of the game, whose build the next upload carries.
function task(deps: Deps, name: string) {
  const id = `j_${name}`;
  const number = Number(TICKET) + deps.db.select().from(schema.jobs).all().length;
  const template = deps.db.select().from(schema.jobs).where(eq(schema.jobs.id, ids.job)).get()!;
  deps.db
    .insert(schema.jobs)
    .values({ ...template, id, aiurRepo: REPO, aiurIssueNumber: number, idempotencyKey: name })
    .run();
  deps.db
    .insert(schema.jobProjections)
    .values({
      jobId: id,
      daemonSlug: name,
      ticket: String(number),
      stage: 'final_tests',
      stageText: 'Final tests',
      lifecycle: 'completed',
      updatedAt: template.updatedAt,
    })
    .run();
  const resolved = { gameId: ids.game, repo: REPO, kind: template.kind };
  const about = { title: 'Game', family: 'f', pov: 'iso', genre: 'g', multiplayer: false } as const;
  deps.registry.ticketJobResolver = async () => ({ ...resolved, jobId: id, game: about });
  return id;
}

async function send(app: App, sha: string) {
  const response = await upload(app, archiveOf(builtFiles()), { 'x-gm-sha': sha });
  expect(response.status).toBe(201);
  return (await response.json()) as { state: string; buildId: string };
}

const newest = (deps: Deps) =>
  deps.db.select().from(schema.branches).where(eq(schema.branches.id, ids.main)).get()!.latestBuildId;
const builds = (deps: Deps) => deps.db.select().from(schema.builds).all();

it('keeps the newer build when the build of an older commit arrives last, and ends that task as done', async () => {
  const { deps, app, older, newer } = game();
  task(deps, 'second');
  const first = await send(app, newer);
  const late = task(deps, 'first');
  expect(await send(app, older)).toEqual({ state: 'done', buildId: first.buildId });
  expect(newest(deps)).toBe(first.buildId);
  expect(builds(deps)).toHaveLength(1);

  // The chat's closing line comes from this answer: `done` with no reasons reads "Done", never "That didn't work".
  const job = await app.request(`${jobsPrefix}/jobs/${late}`, { headers: asUser(ids.user) });
  expect(job.status).toBe(200);
  const shown = (await job.json()) as Record<string, unknown>;
  expect(shown).toMatchObject({ state: 'done' });
  expect(shown.failureReasons ?? []).toEqual([]);
  expect(listSince(deps.sqlite, late, 0)).toEqual([]);
});

it('leaves no staged files, lock or waiting check behind, and the next build publishes', async () => {
  const { deps, app, older, newer, repo } = game();
  task(deps, 'second');
  await send(app, newer);
  const late = task(deps, 'first');
  await send(app, older);
  expect(readdirSync(join(deps.config.gamesRoot, '.staging'))).toEqual([]);
  const check = deps.db.select().from(schema.publishChecks).where(eq(schema.publishChecks.gitSha, older)).get()!;
  expect(check).toMatchObject({ publishResult: 'skipped', buildId: null });

  // The sweep finds nothing left to finish or to fail.
  await sweepBuilds(deps, 0);
  await sweepBuilds(deps, 0);
  expect(existsSync(join(deps.config.gamesRoot, '.completed', late))).toBe(false);
  expect(deps.db.select().from(schema.jobs).where(eq(schema.jobs.id, late)).get()!.state).toBe('done');

  task(deps, 'third');
  const third = await send(app, repo.commit('third task'));
  expect(newest(deps)).toBe(third.buildId);
});

it('compares a game in a repository of its own in that repository', async () => {
  const { deps, app, older, newer } = game({ own: true });
  const other = mkdtempSync(join(tmpdir(), 'ogm-late-other-'));
  repository(other).commit('another game');
  addDaemon(deps, 'shared', 'example/shared-games', other, 4102);
  task(deps, 'second');
  const first = await send(app, newer);
  task(deps, 'first');
  expect(await send(app, older)).toEqual({ state: 'done', buildId: first.buildId });
  expect(newest(deps)).toBe(first.buildId);
});

it('replaces the build when the commits arrive in order', async () => {
  const { deps, app, older, newer } = game();
  task(deps, 'first');
  const first = await send(app, older);
  task(deps, 'second');
  const second = await send(app, newer);
  expect(second.buildId).not.toBe(first.buildId);
  expect(newest(deps)).toBe(second.buildId);
});

it('replaces the build with a revert, whose commit is newer though its content is older', async () => {
  const { deps, app, older, newer, repo } = game();
  task(deps, 'second');
  await send(app, newer);
  repo.git('revert', '--no-edit', newer);
  const revert = repo.git('rev-parse', 'HEAD');
  expect(repo.git('rev-parse', `${revert}^{tree}`)).toBe(repo.git('rev-parse', `${older}^{tree}`));
  task(deps, 'undo');
  const undone = await send(app, revert);
  expect(newest(deps)).toBe(undone.buildId);
  expect(builds(deps)).toHaveLength(2);
});

it('publishes a second build of the same commit as before', async () => {
  const { deps, app, newer } = game();
  task(deps, 'second');
  const first = await send(app, newer);
  task(deps, 'again');
  const second = await send(app, newer);
  expect(second.buildId).not.toBe(first.buildId);
  expect(newest(deps)).toBe(second.buildId);
});

it('publishes as usual when git cannot say which commit is newer', async () => {
  const { deps, app, newer } = game();
  task(deps, 'second');
  await send(app, newer);
  task(deps, 'unknown');
  const unknown = await send(app, 'd'.repeat(40));
  expect(newest(deps)).toBe(unknown.buildId);
});

it('still builds an older commit that gm publish sends on purpose', async () => {
  const { deps, app, older, newer } = game();
  task(deps, 'second');
  await send(app, newer);
  const body = archiveOf(builtFiles());
  const headers = { 'x-ogm-internal': INTERNAL_TOKEN, 'x-gm-sha': older };
  const passed = (name: string) => ({ name, result: 'passed' });
  const record = await app.request(`${operatorPrefix}/games/late/publish-checks`, {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({
      gitSha: older,
      artifactSha256: createHash('sha256').update(body).digest('hex'),
      surface: 'game',
      sizes: [],
      checks: [passed('pnpm run build'), passed('pnpm run test')],
    }),
  });
  const { id } = (await record.json()) as { id: string };
  const response = await app.request(`${operatorPrefix}/games/late/builds`, {
    method: 'POST',
    headers: { ...headers, 'x-gm-check-id': id, 'content-type': 'application/gzip' },
    body,
  });
  expect(response.status).toBe(201);
  expect(newest(deps)).toBe(((await response.json()) as { buildId: string }).buildId);
  expect(builds(deps)).toHaveLength(2);
});

it('tells the owner that the game is playable when the first playable task was the late one', async () => {
  const { deps, app, older, newer } = game();
  const owner = 'u_00000000-0000-4000-8000-000000000001';
  deps.db.update(schema.games).set({ ownerId: owner }).where(eq(schema.games.id, ids.game)).run();
  const parent = task(deps, 'parent');
  deps.db.update(schema.jobs).set({ kind: 'new_game', state: 'done' }).where(eq(schema.jobs.id, parent)).run();
  task(deps, 'second');
  await send(app, newer);
  const deliver = vi.fn(async () => undefined);
  const notify = createFirstPlayableNotifier(deps, deliver);
  const late = task(deps, 'first');
  deps.sqlite
    .prepare(
      "UPDATE jobs SET idempotency_key = ?, plan = json_set(plan, '$._firstPlayable', json('true')) WHERE id = ?",
    )
    .run(`planner:${parent}:build`, late);
  await notify();
  expect(deliver).not.toHaveBeenCalled();
  await send(app, older);
  await notify();
  expect(deliver).toHaveBeenCalledTimes(1);
});
