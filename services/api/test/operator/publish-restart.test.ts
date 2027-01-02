import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

import type { AppDeps } from '../../src/app/types.js';
import type { ReleaseRuntime } from '../../src/releases/routes.js';
import * as temporary from '../../../../scripts/test/temp-directories.js';
import { INTERNAL_TOKEN } from '../helpers.js';

// The test run's own cleanup is not part of the process that restarts.
vi.doMock('../../../../scripts/test/temp-directories.js', () => temporary);

const REQUEST_ID = 'j_00000000-0000-4000-8000-0000000003ee';
const PREFIX = '/internal/operator';
const never = () => new Promise<never>(() => {});

/** The API's code as a new process loads it: module state (locks, what is publishing) ends with the old one. */
async function newProcess() {
  vi.resetModules();
  const [{ createApp }, operator, design, releases, fixtures, { publishesIdle }] = await Promise.all([
    import('../../src/app/app.js'),
    import('../../src/operator/routes.js'),
    import('../../src/design/routes.js'),
    import('../../src/releases/routes.js'),
    import('../builds/fixtures.js'),
    import('../../src/builds/job-lock.js'),
  ]);
  const start = (deps: AppDeps, runtime: ReleaseRuntime) => {
    design.setup(deps);
    releases.setReleaseRuntime(deps, runtime);
    return createApp(deps).route(operator.prefix, operator.default);
  };
  return { start, design, releases, fixtures, publishesIdle };
}

/** A listed game on an API that `restart` replaces with a new process on the same database and files. */
async function listedGame() {
  const { start, design, releases, fixtures, publishesIdle } = await newProcess();
  const { allowArchive, archiveOf, builtFiles, CHECK_ID, ids, SHA } = fixtures;
  const { deps } = fixtures.world();
  deps.db.update(schema.games).set({ visibility: 'listed' }).where(eq(schema.games.id, ids.game)).run();
  const { source } = releases.defaultReleaseRuntime(deps);
  const runtime: ReleaseRuntime = { ...releases.releaseRuntimeFor(deps), source };
  const body = archiveOf(builtFiles());
  allowArchive(deps, body);
  let current = start(deps, runtime);
  const publish = (overrides: { headers?: Record<string, string>; body?: Buffer; id?: string } = {}) =>
    Promise.resolve(
      current.request(`${PREFIX}/games/castle-game/builds`, {
        method: 'POST',
        headers: {
          'x-ogm-internal': INTERNAL_TOKEN,
          'x-gm-sha': SHA,
          'x-gm-check-id': CHECK_ID,
          'x-gm-request-id': overrides.id ?? REQUEST_ID,
          ...overrides.headers,
        },
        body: overrides.body ?? body,
      }),
    );
  const restart = async () => {
    current = (await newProcess()).start(deps, runtime);
  };
  return {
    deps,
    runtime,
    publish,
    restart,
    fixtures,
    publishesIdle,
    designSource: design.getDesignRuntime(deps).source,
    builds: () => deps.db.select().from(schema.builds).all(),
    releases: () => deps.db.select().from(schema.releases).all(),
    job: () => deps.db.select().from(schema.jobs).where(eq(schema.jobs.id, REQUEST_ID)).get(),
    live: () => deps.db.select().from(schema.branches).where(eq(schema.branches.id, ids.main)).get()!.latestBuildId,
    directory: (id: string) => join(deps.config.gamesRoot, ids.game, id),
  };
}

type Game = Awaited<ReturnType<typeof listedGame>>;

async function expectOneRelease(game: Game, response: Response, buildId: string) {
  expect([response.status, await response.json()]).toMatchObject([
    201,
    { state: 'done', jobId: REQUEST_ID, buildId, publishResult: 'published' },
  ]);
  expect(game.builds()).toMatchObject([{ id: buildId, status: 'tested' }]);
  expect(game.releases()).toMatchObject([{ buildId }]);
  expect(game.live()).toBe(buildId);
  expect(game.job()?.state).toBe('done');
  expect(existsSync(join(game.directory(buildId), '.complete'))).toBe(true);
  expect(existsSync(join(game.directory(buildId), 'index.html'))).toBe(true);
}

it('releases the stored build once when the API restarts before the answer arrives', async () => {
  const game = await listedGame();
  const execute = vi.spyOn(game.runtime.commit, 'execute').mockImplementationOnce(never);
  void game.publish();
  await vi.waitFor(() => expect(execute).toHaveBeenCalled());
  const [stored] = game.builds();
  expect(game.live()).toBe(stored!.id);
  expect(game.releases()).toEqual([]);

  await game.restart();
  await expectOneRelease(game, await game.publish(), stored!.id);
  // Asking once more only repeats the answer.
  await expectOneRelease(game, await game.publish(), stored!.id);
});

it('does not release again when the API stopped right after the release', async () => {
  const game = await listedGame();
  const first = (await (await game.publish()).json()) as { buildId: string };
  game.deps.db
    .update(schema.jobs)
    .set({ state: 'filed', terminalAt: null })
    .where(eq(schema.jobs.id, REQUEST_ID))
    .run();
  game.deps.db.update(schema.publishChecks).set({ publishResult: 'pending' }).run();

  await game.restart();
  await expectOneRelease(game, await game.publish(), first.buildId);
});

it('uploads a half-stored build again under its own id, and keeps it unplayable until it is whole', async () => {
  const game = await listedGame();
  const manifest = vi.spyOn(game.designSource, 'manifest').mockImplementation(never);
  void game.publish();
  await vi.waitFor(() => expect(manifest).toHaveBeenCalled());
  const [stored] = game.builds();
  expect(stored?.status).toBe('building');
  expect(game.live()).toBeNull();
  rmSync(join(game.directory(stored!.id), 'index.html'));

  await game.restart();
  await expectOneRelease(game, await game.publish(), stored!.id);
});

it('continues a publish that stopped before its build was stored', async () => {
  const game = await listedGame();
  const manifest = vi.spyOn(game.designSource, 'manifest').mockImplementation(never);
  void game.publish();
  await vi.waitFor(() => expect(manifest).toHaveBeenCalled());
  rmSync(game.directory(game.builds()[0]!.id), { recursive: true });
  game.deps.db.delete(schema.builds).run();

  await game.restart();
  const response = await game.publish();
  await expectOneRelease(game, response, game.builds()[0]!.id);
});

it('leaves a newer build live when an older publish is continued after it', async () => {
  const game = await listedGame();
  const execute = vi.spyOn(game.runtime.commit, 'execute').mockImplementationOnce(never);
  void game.publish();
  await vi.waitFor(() => expect(execute).toHaveBeenCalled());
  await game.restart();
  game.runtime.now = () => new Date('2026-11-02T00:00:00.000Z');
  const newer = (await (await game.publish({ id: 'j_00000000-0000-4000-8000-0000000003ef' })).json()) as {
    buildId: string;
  };

  const late = await game.publish();
  expect([late.status, await late.json()]).toMatchObject([422, { state: 'failed', reason: 'build_superseded' }]);
  expect(game.live()).toBe(newer.buildId);
  expect(game.releases()).toMatchObject([{ buildId: newer.buildId }]);
});

it('answers a request sent twice at the same time with one build', async () => {
  const game = await listedGame();
  const [first, second] = await Promise.all([game.publish(), game.publish()]);
  const { buildId } = (await first.clone().json()) as { buildId: string };
  await expectOneRelease(game, first, buildId);
  await expectOneRelease(game, second, buildId);
});

it('refuses the same request id for other content, and repeats a stored refusal', async () => {
  const game = await listedGame();
  const { allowArchive, archiveOf, builtFiles } = game.fixtures;
  const refused = archiveOf(builtFiles(undefined, { manifest: false }));
  allowArchive(game.deps, refused);
  const reason = { errors: ['manifest_invalid'] };
  expect((await game.publish({ body: refused })).status).toBe(422);
  const repeated = await game.publish({ body: refused });
  expect([repeated.status, await repeated.json()]).toMatchObject([422, reason]);

  const other = archiveOf(builtFiles());
  allowArchive(game.deps, other);
  const conflict = await game.publish({ body: other });
  expect([conflict.status, await conflict.json()]).toMatchObject([409, { error: 'publish_request_conflict' }]);
  expect(game.builds()).toEqual([]);
});

it('tells a stopping API when the running publish has finished', async () => {
  const game = await listedGame();
  expect(game.publishesIdle()).toBeNull();
  const release = Promise.withResolvers<{ ok: true; sha: string }>();
  const execute = vi.spyOn(game.runtime.commit, 'execute').mockImplementationOnce(() => release.promise);
  const answer = game.publish();
  await vi.waitFor(() => expect(execute).toHaveBeenCalled());
  let idle = false;
  const waiting = game.publishesIdle()!.then(() => (idle = true));
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(idle).toBe(false);
  release.resolve({ ok: true, sha: 'd'.repeat(40) });
  await waiting;
  expect(game.job()?.state).toBe('done');
  expect((await answer).status).toBe(201);
});

it('makes no version of a build that is uploaded with a hold', async () => {
  const game = await listedGame();
  const answer = await game.publish({ headers: { 'x-gm-hold': 'kim' } });
  expect([answer.status, await answer.json()]).toMatchObject([201, { state: 'done', publishResult: 'pending' }]);
  expect(game.releases()).toEqual([]);
  expect(game.builds()).toMatchObject([{ id: game.live(), status: 'tested' }]);
});
