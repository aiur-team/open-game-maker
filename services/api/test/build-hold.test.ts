import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { schema } from '@ogm/db';
import { INPUT_CASE_IDS, type InputResult } from '@ogm/gm-verify';
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

import { testTempDir } from '../../../scripts/test/temp-directories.js';
import { currentPublishedBuild, newestBuild, recentlySupersededBuild } from '../src/artifacts/published.js';
import { switchBranchBuild } from '../src/design/reapply.js';
import { resolveBranch } from '../src/design/store.js';
import { askInputCheck, inputCheckTurn } from '../src/input-checks/run.js';
import { settleWaitingRelease } from '../src/input-checks/waiting.js';
import { playersVersion } from '../src/promotions/players.js';
import { recordReleaseCheck } from '../src/releases/release-check-store.js';
import { applyReleaseCheck } from '../src/releases/release-check.js';
import { setReleaseRuntime } from '../src/releases/routes.js';
import { publish as release } from '../src/releases/service.js';
import { manifest } from './builds/fixtures.js';
import { asUser, INTERNAL_TOKEN, makeApp } from './helpers.js';
import { designDoc, gravityControl, ids, insertBuild, publish, setup } from './release-fixtures.js';

const passes = (): InputResult[] => INPUT_CASE_IDS.map((id) => ({ id, verdict: 'pass', reason: 'ok' }));
const fails = (): InputResult[] => passes().map((one) => ({ ...one, verdict: 'fail' }));

/** A listed game whose tested build waits for its input check, behind the real gate. */
async function world() {
  const { deps, runtime, source } = setup();
  delete deps.inputChecks;
  deps.config.inputCheckKeyFile = join(testTempDir('ogm-input-key-'), 'key.pem');
  deps.db.update(schema.games).set({ visibility: 'listed', releaseState: 'released' }).run();
  const add = (id: string) => {
    insertBuild(deps, source, { id });
    source.set(ids.game, id, designDoc(), { ...manifest(), controls: [gravityControl] });
    const folder = join(deps.config.gamesRoot, ids.game, id, 'assets');
    mkdirSync(folder);
    const entries = [{ sha256: 'a'.repeat(64), url: 'index.html', sourcePath: 'index.html', bytes: 5 }];
    writeFileSync(join(folder, 'cache-plan.json'), JSON.stringify({ entries }));
  };
  const wait = (buildId: string) =>
    deps.db
      .insert(schema.publishChecks)
      .values({
        ...{ id: `pc_${buildId}`, gameId: ids.game, gitSha: 'a'.repeat(40), buildId, surface: 'game' },
        ...{ sizesJson: '[]', checksJson: '[]', result: 'passed', publishResult: 'pending', createdAt: 'x' },
      })
      .run();
  add(ids.build);
  wait(ids.build);
  deps.db.update(schema.branches).set({ latestBuildId: ids.build }).run();
  const { app } = await makeApp(deps);
  setReleaseRuntime(deps, runtime);
  const ask = async (path: string, by?: string) => {
    const headers = { 'x-ogm-internal': INTERNAL_TOKEN, 'content-type': 'application/json' };
    const init = by === undefined ? { headers } : { method: 'POST', headers, body: JSON.stringify({ by }) };
    const answer = await app.request(`/internal/operator/builds/${path}`, init);
    return { status: answer.status, body: (await answer.json()) as Record<string, unknown> };
  };
  return {
    ...{ deps, runtime, app, ask },
    hold: () => ask(`${ids.build}/hold`, 'kim'),
    release: () => ask(`${ids.build}/release`, 'kim'),
    replace: () => {
      add(ids.build2);
      const main = resolveBranch(deps.sqlite, ids.game, 'main');
      return switchBranchBuild(deps.sqlite, source, main, ids.build2, { actor: 'x', token: 0 });
    },
    turn: (results = passes(), meanwhile: () => Promise<unknown> = async () => {}) =>
      inputCheckTurn(
        deps,
        (gameId, buildId) => settleWaitingRelease(deps, runtime, gameId, buildId),
        async () => {
          await meanwhile();
          return results;
        },
      ),
    versions: () => deps.db.select().from(schema.releases).all().length,
    result: () =>
      deps.db.select().from(schema.publishChecks).where(eq(schema.publishChecks.buildId, ids.build)).get()!
        .publishResult,
    events: () => deps.lines.map(({ event, by }) => ({ event, by })),
  };
}

it('makes no version of a held build that passes, and one as soon as it is released', async () => {
  const at = await world();
  expect(await at.hold()).toMatchObject({ status: 200, body: { held: { by: 'kim' } } });
  expect(await at.turn()).toBe(ids.build);
  await at.turn();
  expect([at.versions(), at.result()]).toEqual([0, 'pending']);
  /* The people who make the game play it, and its players don't. */
  expect(newestBuild(at.deps, ids.game)).toBe(ids.build);

  expect(await at.release()).toMatchObject({ status: 200, body: { publishResult: 'published' } });
  expect(at.versions()).toBe(1);
  expect(currentPublishedBuild(at.deps, ids.game)).toBe(ids.build);
  expect(at.events()).toEqual(
    expect.arrayContaining([
      { event: 'build_held', by: 'kim' },
      { event: 'build_hold_ended', by: 'kim' },
    ]),
  );
  expect(await at.hold()).toMatchObject({ status: 409, body: { error: 'build_released' } });
});

it('goes on holding a build that has not passed, and ends one that failed', async () => {
  const at = await world();
  await at.hold();
  expect(await at.release()).toMatchObject({ status: 409, body: { error: 'input_check_required' } });
  await at.turn();
  expect(at.versions()).toBe(0);

  const other = await world();
  await other.hold();
  await other.turn(fails());
  expect(other.result()).toBe('failed');
  expect(await other.release()).toMatchObject({ status: 409, body: { error: 'input_check_failed' } });
  expect((await other.ask('pending')).body).toMatchObject({ builds: [{ inputCheck: 'failed', held: { by: 'kim' } }] });
  /* Played again on request it passes. This game has no version, so its players get the build with the release. */
  askInputCheck(other.deps, ids.build);
  await other.turn();
  expect(currentPublishedBuild(other.deps, ids.game)).toBeUndefined();
  expect(await other.release()).toMatchObject({ status: 200, body: { held: false } });
  expect(currentPublishedBuild(other.deps, ids.game)).toBe(ids.build);
});

it('does not release a held build that a newer one replaced', async () => {
  const at = await world();
  await at.hold();
  await at.turn();
  await at.replace();
  expect(await at.release()).toMatchObject({ status: 409, body: { error: 'build_superseded' } });
  expect([at.versions(), at.result()]).toEqual([0, 'skipped']);
});

it('holds a build while its version is being prepared, and is refused once it is written', async () => {
  const at = await world();
  const { execute } = at.runtime.commit;
  let held: ReturnType<typeof at.hold> | undefined;
  vi.spyOn(at.runtime.commit, 'execute').mockImplementationOnce((command) => {
    held = at.hold();
    return execute.call(at.runtime.commit, command);
  });
  await at.turn();
  expect(at.versions()).toBe(1);
  expect(await held).toMatchObject({ status: 409, body: { error: 'build_released' } });
});

it('gives a held build no version, whoever asks for one', async () => {
  const at = await world();
  await at.turn(passes());
  const other = await world();
  await other.hold();
  await other.turn();
  const input = { gameId: ids.game, buildId: ids.build, actor: ids.user };
  await expect(release(other.deps, other.runtime, input)).rejects.toMatchObject({ code: 'build_held' });
  expect([at.versions(), other.versions()]).toEqual([1, 0]);
});

it('makes one version when two ask for the same waiting build at once', async () => {
  const at = await world();
  await at.hold();
  await at.turn();
  const both = await Promise.all([at.release(), at.turn(), at.turn()]);
  expect(both[0]).toMatchObject({ body: { publishResult: 'published' } });
  expect([at.versions(), at.result()]).toEqual([1, 'published']);
});

it('ends the hold when somebody presses Publish', async () => {
  const at = await world();
  await at.hold();
  await at.turn();
  expect((await publish(at.app, ids.build)).status).toBe(201);
  await at.turn();
  expect([at.versions(), at.result()]).toEqual([1, 'published']);
});

it('stays held when a press on Publish is refused', async () => {
  const at = await world();
  await at.hold();
  await at.turn();
  const answer = await at.app.request(`/api/v1/games/${ids.game}/publish`, {
    method: 'POST',
    headers: { ...asUser(ids.user), 'content-type': 'application/json' },
    body: JSON.stringify({ buildId: ids.build, rev: 7 }),
  });
  expect([answer.status, await answer.json()]).toMatchObject([409, { error: 'design_superseded' }]);
  await at.turn();
  expect([at.versions(), at.result()]).toEqual([0, 'pending']);
});

it('can be released again after a failure that passes', async () => {
  const at = await world();
  await at.hold();
  await at.turn();
  vi.spyOn(at.runtime.commit, 'execute').mockRejectedValueOnce(new Error('no answer'));
  expect(await at.release()).toMatchObject({ status: 200, body: { held: true, publishResult: 'pending' } });
  expect(at.versions()).toBe(0);
  expect(await at.release()).toMatchObject({ body: { held: false, publishResult: 'published' } });
});

it('ends by itself when a newer build takes its place', async () => {
  const at = await world();
  await at.hold();
  await at.turn();
  await at.replace();
  await at.turn();
  expect([at.versions(), at.result()]).toEqual([0, 'skipped']);
});

it('is held also when that is asked while its input check plays, and goes to production only after the release', async () => {
  const at = await world();
  const { config } = at.deps;
  Object.assign(config, { identitySource: 'prod', prodApiUrl: 'http://prod.test', promotionToken: 'x' });
  await at.turn(passes(), at.hold);
  expect([at.versions(), at.result()]).toEqual([0, 'pending']);
  expect(playersVersion(at.deps, ids.game)).toEqual({ state: 'here' });
  await at.release();
  expect(at.versions()).toBe(1);
  expect(playersVersion(at.deps, ids.game)).toEqual({ state: 'saving' });
});

it('waits for the release check too, where that one makes the versions', async () => {
  const at = await world();
  Object.assign(at.deps.config, { gameReleaseCheck: true, artifactReleaseGate: true });
  recordReleaseCheck(at.deps, ids.build, 'pending');
  await at.hold();
  await at.turn();
  const check = { gameId: ids.game, buildId: ids.build, result: 'passed' as const, designRev: 0 };
  expect(await applyReleaseCheck(at.deps, at.runtime, check)).toMatchObject({ publishResult: 'pending' });
  expect(at.versions()).toBe(0);
  expect(await at.release()).toMatchObject({ body: { held: false, publishResult: 'pending' } });
  expect(await applyReleaseCheck(at.deps, at.runtime, check)).toMatchObject({ publishResult: 'published' });
  expect(at.versions()).toBe(1);
});

it('lists every build that waits, held or not', async () => {
  const at = await world();
  const waiting = { game: 'castle-game', buildId: ids.build, inputCheck: 'waiting', held: null };
  expect((await at.ask('pending')).body).toMatchObject({ builds: [waiting] });
  await at.hold();
  await at.turn();
  expect((await at.ask('pending')).body).toMatchObject({
    builds: [{ ...waiting, inputCheck: 'passed', held: { by: 'kim' } }],
  });
  await at.release();
  expect((await at.ask('pending')).body).toEqual({ builds: [] });
  expect((await at.app.request('/internal/operator/builds/pending')).status).toBe(401);
});

it('gives no player a held build of a game that has no version yet', async () => {
  const at = await world();
  await at.hold();
  await at.turn();
  expect(currentPublishedBuild(at.deps, ids.game)).toBeUndefined();
  /* Nor when a newer build takes its place, which ends its wait. */
  await at.replace();
  await at.turn(fails());
  expect(at.result()).toBe('skipped');
  expect(currentPublishedBuild(at.deps, ids.game)).toBeUndefined();
});

it("holds a private game's build, which its players get without a version", async () => {
  const at = await world();
  at.deps.db.update(schema.games).set({ visibility: 'private' }).run();
  at.deps.db.update(schema.publishChecks).set({ publishResult: 'skipped_private' }).run();
  expect(await at.hold()).toMatchObject({ status: 200, body: { held: { by: 'kim' } } });
  await at.turn();
  expect(currentPublishedBuild(at.deps, ids.game)).toBeUndefined();
  expect((await at.ask('pending')).body).toMatchObject({ builds: [{ buildId: ids.build, held: { by: 'kim' } }] });
  expect(await at.release()).toMatchObject({ status: 200, body: { held: false, publishResult: 'skipped_private' } });
  expect([currentPublishedBuild(at.deps, ids.game), at.versions()]).toEqual([ids.build, 0]);
  expect((await at.ask('pending')).body).toEqual({ builds: [] });
  /* Its players have it now. */
  expect(await at.hold()).toMatchObject({ status: 409, body: { error: 'build_released' } });
});

it('leaves players the build before for a while after a hold ends, and drops a replaced one from the list', async () => {
  const at = await world();
  at.deps.db.update(schema.games).set({ visibility: 'private' }).run();
  at.deps.db.update(schema.publishChecks).set({ publishResult: 'skipped_private' }).run();
  await at.turn();
  await at.replace();
  for (const [id, createdAt] of [
    [ids.build, '2026-01-01'],
    [ids.build2, '2026-01-02'],
  ] as const)
    at.deps.db.update(schema.builds).set({ createdAt }).where(eq(schema.builds.id, id)).run();
  at.deps.db.update(schema.publishChecks).set({ buildId: ids.build2 }).run();
  expect((await at.ask(`${ids.build2}/hold`, 'kim')).status).toBe(200);
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() - 5 * 3_600_000 });
  await at.turn();
  vi.useRealTimers();
  expect(currentPublishedBuild(at.deps, ids.game)).toBe(ids.build);
  expect((await at.ask(`${ids.build2}/release`, 'kim')).status).toBe(200);
  expect(currentPublishedBuild(at.deps, ids.game)).toBe(ids.build2);
  expect(recentlySupersededBuild(at.deps, ids.game, ids.build)).toBe(true);

  const other = await world();
  other.deps.db.update(schema.games).set({ visibility: 'private' }).run();
  other.deps.db.update(schema.publishChecks).set({ publishResult: 'skipped_private' }).run();
  await other.hold();
  await other.replace();
  expect((await other.ask('pending')).body).toEqual({ builds: [] });
});
