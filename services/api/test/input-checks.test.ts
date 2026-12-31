import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { schema } from '@ogm/db';
import { INPUT_CASE_IDS, type InputResult } from '@ogm/gm-verify';
import { eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';

import { testTempDir } from '../../../scripts/test/temp-directories.js';
import { currentPublishedBuild, newestBuild, recentlySupersededBuild } from '../src/artifacts/published.js';
import { switchBranchBuild } from '../src/design/reapply.js';
import { resolveBranch } from '../src/design/store.js';
import { inputExceptions, keepReleasedGames } from '../src/input-checks/before.js';
import { cleared, proofOf } from '../src/input-checks/gate.js';
import { forgetKeys } from '../src/input-checks/record.js';
import { askInputCheck, inputCheckStatus, inputCheckTurn, runInputCheck } from '../src/input-checks/run.js';
import { startInputChecks } from '../src/input-checks/start.js';
import { settleWaitingRelease } from '../src/input-checks/waiting.js';
import { backfillReleases } from '../src/releases/backfill.js';
import { createRoom } from '../src/rooms/rooms.js';
import { publish as release, rollback } from '../src/releases/service.js';
import { manifest } from './builds/fixtures.js';
import { asUser, INTERNAL_TOKEN, makeApp } from './helpers.js';
import {
  designDoc,
  gravityControl,
  ids,
  insertBuild,
  insertManualTransaction,
  publish,
  setGravity,
  setup,
} from './release-fixtures.js';

const passes = (): InputResult[] => INPUT_CASE_IDS.map((id) => ({ id, verdict: 'pass', reason: 'ok' }));
const without = (gone: string) => passes().filter(({ id }) => id !== gone);
const failing = (bad: string): InputResult[] =>
  passes().map((one) => (one.id === bad ? { id: bad, verdict: 'fail', reason: '"New Game" is still there' } : one));

type World = Awaited<ReturnType<typeof world>>;
const played = (deps: World['deps'], results: InputResult[], buildId: string = ids.build) =>
  runInputCheck(deps, { gameId: ids.game, buildId }, async () => results);

/** A listed game with one tested build that nobody has checked, behind the real gate. */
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
  add(ids.build);
  deps.db.update(schema.branches).set({ latestBuildId: ids.build }).run();
  const { app } = await makeApp(deps);
  const refusal = async (buildId: string = ids.build) => {
    const answer = await publish(app, buildId as typeof ids.build);
    return answer.status === 201 ? 'released' : ((await answer.json()) as { error: string }).error;
  };
  const toMain = (id: string) =>
    switchBranchBuild(deps.sqlite, source, resolveBranch(deps.sqlite, ids.game, 'main'), id, { actor: 'x', token: 0 });
  return { deps, runtime, source, app, add, refusal, toMain };
}
const proofRow = (deps: World['deps'], buildId: string = ids.build, kind = 'check') =>
  deps.db
    .select()
    .from(schema.appMeta)
    .where(eq(schema.appMeta.key, `input-${kind}:${buildId}`))
    .get();

describe('a release', () => {
  it('needs a passed input check, and then goes out', async () => {
    const { deps, refusal } = await world();
    expect(await refusal()).toBe('input_check_required');
    expect(deps.db.select().from(schema.releases).all()).toEqual([]);
    expect(await played(deps, passes())).toBe('passed');
    expect(await refusal()).toBe('released');
  });

  /* The reported game was released by an agent through this very function, with the owner's rights. */
  it.each([
    ['the owner', {}],
    ['a script that publishes a listed game', { requireListed: true }],
    ['the backfill', { mode: 'backfill' as const }],
  ])('is refused for %s all the same', async (_who, options) => {
    const { deps, runtime } = await world();
    const input = { gameId: ids.game, buildId: ids.build, actor: ids.user, ...options };
    await expect(release(deps, runtime, input)).rejects.toMatchObject({ code: 'input_check_required' });
  });

  it('is refused by the backfill of every game at once', async () => {
    const { deps, runtime } = await world();
    const { games } = await backfillReleases(deps, runtime);
    expect(games).toMatchObject([{ error: 'input_check_required' }]);
  });

  it('is refused after a failed run', async () => {
    const { deps, refusal } = await world();
    expect(await played(deps, failing('mouse'))).toBe('failed');
    expect(await refusal()).toBe('input_check_failed');
  });

  it.each(INPUT_CASE_IDS)('is refused after a run that stopped before %s', async (id) => {
    const { deps, refusal } = await world();
    expect(await played(deps, without(id))).toBe('inconclusive');
    expect(await refusal()).toBe('input_check_required');
  });

  it('is refused with the record of another build', async () => {
    const { deps, add, refusal } = await world();
    await played(deps, passes());
    add(ids.build2);
    deps.db
      .insert(schema.appMeta)
      .values({ key: `input-check:${ids.build2}`, value: proofRow(deps)!.value })
      .run();
    expect(await refusal(ids.build2)).toBe('input_check_required');
  });

  it('is refused with an edited record', async () => {
    const { deps, refusal } = await world();
    await played(deps, failing('mouse'));
    const signed = JSON.parse(proofRow(deps)!.value) as { body: string; signature: string };
    const body = signed.body.replace('"passed":false', '"passed":true').replaceAll('"fail"', '"pass"');
    expect(body).not.toBe(signed.body);
    deps.db
      .update(schema.appMeta)
      .set({ value: JSON.stringify({ ...signed, body }) })
      .run();
    expect(await refusal()).toBe('input_check_required');
  });

  it('is refused with a record signed by anybody else', async () => {
    const [mine, other] = [await world(), await world()];
    await played(other.deps, passes());
    mine.deps.db.insert(schema.appMeta).values(proofRow(other.deps)!).run();
    expect(await mine.refusal()).toBe('input_check_required');
  });

  it('is refused when the files changed after the check', async () => {
    const { deps, refusal } = await world();
    await played(deps, passes());
    const plan = join(deps.config.gamesRoot, ids.game, ids.build, 'assets', 'cache-plan.json');
    writeFileSync(plan, readFileSync(plan, 'utf8').replace('aaaa', 'bbbb'));
    expect(await refusal()).toBe('input_check_required');
  });

  it('of a changed design on a checked build needs no new check', async () => {
    const { deps, refusal } = await world();
    await played(deps, passes());
    expect(await refusal()).toBe('released');
    insertManualTransaction(deps, { id: ids.tx1, rev: 1, label: 'Gravity', ...setGravity(4) });
    deps.db.update(schema.branches).set({ headRev: 1 }).run();
    expect(await refusal()).toBe('released');
    expect(deps.db.select().from(schema.releases).all()).toHaveLength(2);
  });
});

it('takes no result from outside: the operator can only ask', async () => {
  const { deps, app } = await world();
  const path = `/internal/operator/games/castle-game/builds/${ids.build}/input-check`;
  const headers = { 'x-ogm-internal': INTERNAL_TOKEN, 'content-type': 'application/json' };
  const answer = await app.request(path, { method: 'POST', headers, body: JSON.stringify({ results: passes() }) });
  expect(await answer.json()).toMatchObject({ state: 'checking' });
  expect(cleared(deps, ids.build)).toBe(false);
  expect((await app.request(path, { method: 'POST' })).status).toBe(401);
});

it('keeps its key to itself', async () => {
  const { deps } = await world();
  await played(deps, passes());
  expect(statSync(deps.config.inputCheckKeyFile!).mode & 0o777).toBe(0o600);
});

/* Without a build there is nothing to sign, and the key was then taken for lost at every later start. */
it('starts on an instance without any game, and starts again', async () => {
  const { deps } = await world();
  deps.db.delete(schema.games).run();
  for (let start = 0; start < 2; start += 1) {
    startInputChecks(deps).stop();
    forgetKeys();
  }
  expect(deps.lines.map(({ event }) => event)).not.toContain('input_check_off');
});

const wait = (deps: World['deps']) =>
  deps.db
    .insert(schema.publishChecks)
    .values({
      ...{ id: 'pc_1', gameId: ids.game, gitSha: 'a'.repeat(40), buildId: ids.build, surface: 'game' },
      ...{ sizesJson: '[]', checksJson: '[]', result: 'passed', publishResult: 'pending', createdAt: 'x' },
    })
    .run();

describe('a release that waits', () => {
  const turn = ({ deps, runtime }: World, results: InputResult[]) =>
    inputCheckTurn(
      deps,
      (gameId, buildId) => settleWaitingRelease(deps, runtime, gameId, buildId),
      async () => results,
    );

  it('is made as soon as its build passed', async () => {
    const at = await world();
    wait(at.deps);
    expect(await turn(at, passes())).toBe(ids.build);
    expect(at.deps.db.select().from(schema.releases).all()).toHaveLength(1);
    expect(at.deps.db.select().from(schema.publishChecks).get()!.publishResult).toBe('published');
  });

  it('ends when its build failed', async () => {
    const at = await world();
    wait(at.deps);
    await turn(at, failing('touch-phone-webkit'));
    expect(at.deps.db.select().from(schema.releases).all()).toEqual([]);
    expect(at.deps.db.select().from(schema.publishChecks).get()!.publishResult).toBe('failed');
  });

  it('is not ended by a later failed check when players had the build before', async () => {
    const at = await world();
    await played(at.deps, passes());
    expect(await at.refusal()).toBe('released');
    wait(at.deps);
    await played(at.deps, failing('mouse'));
    await settleWaitingRelease(at.deps, at.runtime, ids.game, ids.build);
    expect(at.deps.db.select().from(schema.publishChecks).get()!.publishResult).toBe('published');
  });

  it('is handled by one turn at a time, however long that takes', async () => {
    const { deps } = await world();
    wait(deps);
    await played(deps, passes());
    let calls = 0;
    const slow = async () => {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 100));
    };
    await Promise.all([inputCheckTurn(deps, slow), inputCheckTurn(deps, slow)]);
    expect(calls).toBe(1);
  });

  it('is made after all when the API stopped between the check and the release', async () => {
    const at = await world();
    wait(at.deps);
    await played(at.deps, passes());
    await turn(at, passes());
    expect(at.deps.db.select().from(schema.releases).all()).toHaveLength(1);
  });

  it('goes on waiting when the host could not play it', async () => {
    const at = await world();
    wait(at.deps);
    await turn(at, without('mouse'));
    expect(at.deps.db.select().from(schema.publishChecks).get()!.publishResult).toBe('pending');
    /* Not again at once; asked for by hand it is. */
    expect(await turn(at, passes())).toBeUndefined();
    askInputCheck(at.deps, ids.build);
    await turn(at, passes());
    expect(at.deps.db.select().from(schema.releases).all()).toHaveLength(1);
  });
});

/** A part that only a person can judge, as the check says it. */
const LOOK = 'no result, a person has to look: its rounds are too short to tell; not proven: left, right';
const unsure = (): InputResult[] =>
  passes().map((one) => (one.id === 'mouse' ? { id: 'mouse', verdict: 'inconclusive', reason: LOOK } : one));

describe('a build that a person has to look at', () => {
  it('never goes out by itself, however often it is played, and names the part and its buttons', async () => {
    const at = await world();
    wait(at.deps);
    const settle = (gameId: string, buildId: string) => settleWaitingRelease(at.deps, at.runtime, gameId, buildId);
    for (let hour = 1; hour <= 6; hour += 1)
      await inputCheckTurn(at.deps, settle, async () => unsure(), hour * 3_600_000);
    expect(at.deps.db.select().from(schema.releases).all()).toEqual([]);
    expect(at.deps.db.select().from(schema.publishChecks).get()!.publishResult).toBe('pending');
    expect(proofRow(at.deps)).toBeUndefined();
    const status = inputCheckStatus(at.deps, ids.build);
    expect(status).toMatchObject({ state: 'not_playable_here' });
    expect(status.results?.filter(({ verdict }) => verdict !== 'pass')).toEqual([
      { id: 'mouse', verdict: 'inconclusive', reason: LOOK },
    ]);
    expect(await at.refusal()).toBe('input_check_required');
  });

  it('goes out on the owner’s word, kept with the name, the time and what was pressed', async () => {
    const at = await world();
    at.deps.config.instanceOwnerId = ids.user;
    await played(at.deps, unsure());
    expect(await at.refusal()).toBe('input_check_required');
    const reason = 'mouse: left and right move the piece, turn turns it';
    const answer = await at.app.request(`/api/v1/games/${ids.game}/builds/${ids.build}/input-override`, {
      method: 'POST',
      headers: { ...asUser(ids.user), 'content-type': 'application/json' },
      body: JSON.stringify({ reason }),
    });
    expect(answer.status).toBe(201);
    const proof = proofOf(at.deps, 'override', ids.build)!;
    expect(proof).toMatchObject({ by: ids.user, name: 'Creator', reason });
    expect(Math.abs(Date.now() - Date.parse(proof.at))).toBeLessThan(60_000);
    expect(await at.refusal()).toBe('released');
  });
});

describe('a release that waits for a busy host', () => {
  it('is not played on a busy host, which says so and uses up no try', async () => {
    const { deps } = await world();
    wait(deps);
    const play = vi.fn(async () => passes());
    const on = (busy?: string) =>
      inputCheckTurn(
        deps,
        async () => {},
        play,
        undefined,
        () => busy,
      );
    for (let times = 0; times < 6; times += 1) expect(await on('the host is busy: load 47')).toBeUndefined();
    expect(play).not.toHaveBeenCalled();
    expect(inputCheckStatus(deps, ids.build)).toEqual({ state: 'waiting', reason: 'the host is busy: load 47' });
    expect(await on()).toBe(ids.build);
    expect(inputCheckStatus(deps, ids.build)).toMatchObject({ state: 'passed' });
  });

  it('tells somebody once when the host stays busy for over an hour', async () => {
    const { deps } = await world();
    wait(deps);
    const file = join(testTempDir('attention-'), 'notes');
    writeFileSync(file, '');
    vi.stubEnv('OGM_ASSET_CDN_ATTENTION', file);
    const turnAt = (minute: number) =>
      inputCheckTurn(
        deps,
        async () => {},
        undefined,
        minute * 60_000,
        () => 'the host is busy: load 47',
      );
    for (const minute of [1, 30, 59]) await turnAt(minute);
    expect(readFileSync(file, 'utf8')).toBe('');
    for (const minute of [62, 70, 200]) await turnAt(minute);
    vi.unstubAllEnvs();
    expect(readFileSync(file, 'utf8').match(/waits for over an hour: the host is busy/gu)).toHaveLength(1);
  });
});

/* A private game's family plays main's newest build without any release, so the gate has to stand there as well. */
it('keeps a private game’s players on the last build that passed', async () => {
  const { deps, add, toMain } = await world();
  deps.db.update(schema.games).set({ visibility: 'private' }).run();
  expect(currentPublishedBuild(deps, ids.game)).toBeUndefined();
  await played(deps, passes());
  add(ids.build2);
  await toMain(ids.build2);
  expect(newestBuild(deps, ids.game)).toBe(ids.build2);
  expect(currentPublishedBuild(deps, ids.game)).toBe(ids.build);
  await played(deps, passes(), ids.build2);
  expect(currentPublishedBuild(deps, ids.game)).toBe(ids.build2);
});

/* Checks run one after another, so a build can pass hours after it was made: its players were on the old one till then. */
it('gives players of the build before their two hours from the pass, not from the upload', async () => {
  const { deps, add, toMain } = await world();
  deps.db.update(schema.games).set({ visibility: 'private' }).run();
  await played(deps, passes());
  add(ids.build2);
  await toMain(ids.build2);
  const day = 24 * 60 * 60_000;
  const at = (offset: number) => new Date(Date.now() + offset).toISOString();
  deps.db
    .update(schema.builds)
    .set({ createdAt: at(-2 * day) })
    .where(eq(schema.builds.id, ids.build))
    .run();
  deps.db
    .update(schema.builds)
    .set({ createdAt: at(-day) })
    .where(eq(schema.builds.id, ids.build2))
    .run();
  expect(recentlySupersededBuild(deps, ids.game, ids.build)).toBe(false);
  await played(deps, passes(), ids.build2);
  expect(recentlySupersededBuild(deps, ids.game, ids.build)).toBe(true);
  /* A build that never passed was never theirs, so nothing keeps it open. */
  deps.db
    .delete(schema.appMeta)
    .where(eq(schema.appMeta.key, `input-check:${ids.build}`))
    .run();
  expect(recentlySupersededBuild(deps, ids.game, ids.build)).toBe(false);
});

/* A room plays the build it is made with, so making one with an unchecked build was a way in. */
it('opens no room on a build that has not passed', async () => {
  const { deps } = await world();
  const guest = { kind: 'user', userId: 'u-guest', displayName: 'Guest', platformRole: 'none' } as const;
  const room = { gameId: ids.game, branchId: ids.main, buildId: ids.build, initialPhase: 'playing' } as const;
  await expect(createRoom(deps, { ...guest, capability: 'player' }, room)).rejects.toMatchObject({
    code: 'room_build_unavailable',
  });
});

it('stops, and does not start over with a new key, when its key is gone', async () => {
  const { deps, refusal } = await world();
  keepReleasedGames(deps);
  await played(deps, passes());
  rmSync(deps.config.inputCheckKeyFile!);
  forgetKeys();
  expect(await refusal()).toBe('input_check_required');
  await expect(played(deps, passes())).rejects.toThrow('key is gone');
});

describe('what people played before', () => {
  it('stays playable, can be gone back to, and is listed with its date and faults', async () => {
    const { deps, runtime, add, refusal, toMain } = await world();
    deps.inputChecks = { cleared: () => true };
    expect(await refusal()).toBe('released');
    delete deps.inputChecks;
    expect(keepReleasedGames(deps, new Date('2026-12-28T00:00:00Z'))).toBe(1);
    await played(deps, failing('mouse'));
    expect(inputExceptions(deps)).toMatchObject([
      {
        slug: 'castle-game',
        kind: 'before',
        since: '2026-12-28T00:00:00.000Z',
        faults: [expect.stringContaining('mouse')],
      },
    ]);
    /* A new build of that game gets no such favour, not even by starting the server again. */
    add(ids.build2);
    await toMain(ids.build2);
    expect(keepReleasedGames(deps)).toBe(0);
    expect(await refusal(ids.build2)).toBe('input_check_required');
    await played(deps, passes(), ids.build2);
    expect(await refusal(ids.build2)).toBe('released');
    expect(inputExceptions(deps)).toEqual([]);
    const first = deps.db.select().from(schema.releases).all()[0]!;
    await rollback(deps, runtime, { gameId: ids.game, releaseId: first.id, actor: ids.user });
    expect(currentPublishedBuild(deps, ids.game)).toBe(ids.build);
  });
});

/* Going back is how players get rid of a bad version, so nothing about the check may stand in its way. */
it('never stops a way back, nor a new design on a build that players had', async () => {
  const { deps, runtime, add, refusal, toMain } = await world();
  await played(deps, passes());
  expect(await refusal()).toBe('released');
  add(ids.build2);
  await toMain(ids.build2);
  await played(deps, passes(), ids.build2);
  expect(await refusal(ids.build2)).toBe('released');
  await played(deps, failing('mouse'));
  keepReleasedGames(deps);
  rmSync(deps.config.inputCheckKeyFile!);
  forgetKeys();
  const first = deps.db.select().from(schema.releases).all()[0]!;
  await rollback(deps, runtime, { gameId: ids.game, releaseId: first.id, actor: ids.user });
  expect(currentPublishedBuild(deps, ids.game)).toBe(ids.build);
  expect(await refusal()).toBe('released');
});

describe('the override', () => {
  const ask = (app: World['app'], user: string, reason = 'The family wants it tonight') =>
    app.request(`/api/v1/games/${ids.game}/builds/${ids.build}/input-override`, {
      method: 'POST',
      headers: { ...asUser(user), 'content-type': 'application/json' },
      body: JSON.stringify({ reason }),
    });

  it('is the instance owner’s alone, and stands on the version', async () => {
    const { deps, app, refusal } = await world();
    /* The game's own maker, but not the owner of the instance. */
    expect((await ask(app, ids.user)).status).toBe(403);
    deps.config.instanceOwnerId = ids.user;
    expect((await ask(app, ids.user, 'short')).status).toBe(400);
    expect((await ask(app, ids.user)).status).toBe(201);
    expect(await refusal()).toBe('released');
    const { releases } = (await (
      await app.request(`/api/v1/games/${ids.game}/releases`, { headers: asUser(ids.user) })
    ).json()) as { releases: { unchecked?: unknown }[] };
    expect(releases[0]!.unchecked).toMatchObject({ by: 'Creator', reason: 'The family wants it tonight' });
    expect(deps.lines.some((line) => line.event === 'input_check_overridden')).toBe(true);
  });
});
