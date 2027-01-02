import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as later } from 'node:timers/promises';

import { schema } from '@ogm/db';
import { INPUT_CASE_IDS, type InputResult } from '@ogm/gm-verify';
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

import { testTempDir } from '../../../scripts/test/temp-directories.js';
import { cleared, proofOf } from '../src/input-checks/gate.js';
import {
  askInputCheck,
  foundSoFar,
  inputCheckStatus,
  inputCheckTurn,
  stopPlaying,
  watchRun,
  type PlayInputs,
} from '../src/input-checks/run.js';
import { manifest } from './builds/fixtures.js';
import { designDoc, ids, insertBuild, setup } from './release-fixtures.js';

// Which build the one place of the input check goes to, and what is kept of a check that is not done (#4902).

const passes = (only: readonly string[] = INPUT_CASE_IDS): InputResult[] =>
  only.map((id) => ({ id, verdict: 'pass', reason: 'ok' }));
const late = (bad: string): InputResult[] =>
  passes().map((one) => (one.id === bad ? { id: bad, verdict: 'inconclusive', reason: 'not done after 300 s' } : one));
const HOUR = 3_600_000;

function world() {
  const { deps, source } = setup();
  delete deps.inputChecks;
  deps.config.inputCheckKeyFile = join(testTempDir('ogm-input-key-'), 'key.pem');
  const files = (id: string, sha256: string) => {
    const folder = join(deps.config.gamesRoot, ids.game, id, 'assets');
    mkdirSync(folder, { recursive: true });
    const entries = [{ sha256: sha256.repeat(64), url: 'index.html', sourcePath: 'index.html', bytes: 5 }];
    writeFileSync(join(folder, 'cache-plan.json'), JSON.stringify({ entries }));
  };
  const add = (id: string) => {
    insertBuild(deps, source, { id });
    source.set(ids.game, id, designDoc(), manifest());
    files(id, 'a');
  };
  const publishes = (buildId: string | null, publishResult: 'pending' | 'skipped_private', createdAt = 'x') =>
    deps.db
      .insert(schema.publishChecks)
      .values({
        ...{ id: `pc_${buildId}`, gameId: ids.game, gitSha: 'a'.repeat(40), buildId, surface: 'game', createdAt },
        ...{ sizesJson: '[]', checksJson: '[]', result: 'passed', publishResult },
      })
      .run();
  const turn = (play: PlayInputs, now?: number, on = deps) => inputCheckTurn(on, async () => {}, play, now);
  add(ids.build);
  deps.db.update(schema.branches).set({ latestBuildId: ids.build }).run();
  /* A game's newest build is played when a job made it. */
  deps.db.update(schema.builds).set({ jobId: 'j_1' }).run();
  return { deps, add, files, publishes, turn };
}

it('starts no build that nobody waits for while a publish runs, but one that a release waits for', async () => {
  const { deps, add, publishes, turn } = world();
  const now = Date.now();
  publishes(null, 'pending', new Date(now - 60_000).toISOString());
  expect(await turn(async () => passes(), now)).toBeUndefined();
  add(ids.build2);
  publishes(ids.build2, 'pending');
  expect(await turn(async () => passes(), now)).toBe(ids.build2);
  /* A publish that broke off holds nothing up for good. */
  expect(await turn(async () => passes(), now + HOUR)).toBe(ids.build);
  expect(cleared(deps, ids.build)).toBe(true);
});

it('plays the waiting release of a private game before a newer build that nobody published', async () => {
  const { deps, add, publishes, turn } = world();
  add(ids.build2);
  const game = deps.db.select().from(schema.games).get()!;
  const main = deps.db.select().from(schema.branches).get()!;
  /* The newest build of another game, which was only merged. */
  deps.db
    .insert(schema.games)
    .values({ ...game, id: 'g_other', slug: 'other' })
    .run();
  deps.db
    .insert(schema.branches)
    .values({ ...main, id: 'b_other', gameId: 'g_other' })
    .run();
  deps.db.update(schema.builds).set({ createdAt: '2099-01-01' }).where(eq(schema.builds.id, ids.build)).run();
  deps.db.update(schema.branches).set({ latestBuildId: ids.build2 }).where(eq(schema.branches.id, main.id)).run();
  publishes(ids.build2, 'skipped_private');
  expect(await turn(async () => passes())).toBe(ids.build2);
  expect(await turn(async () => passes())).toBe(ids.build);
});

it('keeps the number of tries over a restart, until somebody asks or the files change', async () => {
  const { deps, files, turn } = world();
  const broken: PlayInputs = async () => late('mouse');
  for (let hour = 1; hour <= 4; hour += 1) expect(await turn(broken, hour * HOUR)).toBe(ids.build);
  const restarted = { ...deps };
  const play = vi.fn<PlayInputs>(broken);
  expect(await turn(play, 9 * HOUR, restarted)).toBeUndefined();
  expect(inputCheckStatus(restarted, ids.build)).toMatchObject({
    state: 'not_playable_here',
    results: expect.arrayContaining([expect.objectContaining({ id: 'mouse', verdict: 'inconclusive' })]),
  });
  files(ids.build, 'b');
  expect(inputCheckStatus(restarted, ids.build).state).toBe('waiting');
  expect(await turn(play, 9 * HOUR, restarted)).toBe(ids.build);
  for (let hour = 10; hour <= 12; hour += 1) await turn(play, hour * HOUR, restarted);
  expect(await turn(play, 20 * HOUR, restarted)).toBeUndefined();
  askInputCheck(restarted, ids.build);
  expect(await turn(play, 20 * HOUR, restarted)).toBe(ids.build);
});

it('counts no try that the API cut off itself as it stopped', async () => {
  const { deps, turn } = world();
  for (let restart = 1; restart <= 5; restart += 1) {
    const api = { ...deps };
    const cut: PlayInputs = async () => {
      stopPlaying(api);
      return passes(['declared']);
    };
    expect(await turn(cut, HOUR, api)).toBe(ids.build);
  }
  expect(await turn(async (_deps, _dist, _out, _alone, options) => passes(options?.only), HOUR)).toBe(ids.build);
  expect(cleared(deps, ids.build)).toBe(true);
});

it('plays only the part again that ran out of time, and every part once the files change', async () => {
  const { deps, turn } = world();
  await turn(async () => late('mouse'), HOUR);
  expect(cleared(deps, ids.build)).toBe(false);
  const play = vi.fn<PlayInputs>(async (_deps, _dist, _out, _alone, options) => passes(options?.only));
  expect(await turn(play, 2 * HOUR, { ...deps })).toBe(ids.build);
  expect(play.mock.lastCall![4]!.only).toEqual(['mouse']);
  const proof = proofOf(deps, 'check', ids.build)!;
  expect(proof.passed).toBe(true);
  expect(proof.results!.map(({ id }) => id).sort()).toEqual([...INPUT_CASE_IDS].sort());

  const other = world();
  await other.turn(async () => late('mouse'), HOUR);
  other.files(ids.build, 'b');
  await other.turn(play, 2 * HOUR);
  expect(play.mock.lastCall![4]!.only).toBeUndefined();
});

it('gives up its place once it can not pass, when a release waits for another build', async () => {
  const { deps, add, publishes, turn } = world();
  const asked: boolean[] = [];
  const play: PlayInputs = async (_deps, _dist, _out, _alone, options) => {
    asked.push(options!.giveWay!());
    add(ids.build2);
    publishes(ids.build2, 'pending');
    asked.push(options!.giveWay!());
    return foundSoFar([
      { id: 'declared', verdict: 'pass', reason: 'ok' },
      { id: 'touch-tablet-webkit', verdict: 'inconclusive', reason: 'twice', final: true },
      { id: 'mouse', verdict: 'fail', reason: 'nothing moved, to be played again' },
    ]);
  };
  expect(await turn(play, HOUR)).toBe(ids.build);
  expect(asked).toEqual([false, true]);
  /* A failure that was not played again yet is no verdict about the game. */
  expect(proofOf(deps, 'check', ids.build)).toBeUndefined();
  expect(await turn(async () => passes(), HOUR)).toBe(ids.build2);
  expect(inputCheckStatus(deps, ids.build).results).toHaveLength(3);
});

it('counts no try when a run gives way, and lets the next run go on to its end', async () => {
  const { deps, add, publishes, turn } = world();
  publishes(ids.build, 'pending');
  const gave: (boolean | undefined)[] = [];
  const slow: PlayInputs = async (_deps, _dist, _out, _alone, options) => {
    /* Another release comes in during every run. */
    const other = `b_new${gave.length}`;
    add(other);
    publishes(other, 'pending');
    gave.push(options!.giveWay?.());
    return late('mouse');
  };
  for (let hour = 1; hour <= 7; hour += 1) {
    expect(await turn(slow, hour * HOUR)).toBe(ids.build);
    expect(await turn(async () => passes(), hour * HOUR)).toBe(`b_new${hour - 1}`);
  }
  expect(gave).toEqual([true, undefined, true, undefined, true, undefined, true]);
  expect(inputCheckStatus(deps, ids.build).state).toBe('waiting');
  await turn(slow, 8 * HOUR);
  expect(inputCheckStatus(deps, ids.build).state).toBe('not_playable_here');
});

it('lets a build that gave way rest from the end of its run, not from its start', async () => {
  const { add, publishes, turn } = world();
  add(ids.build2);
  publishes(ids.build, 'pending');
  const clock = vi.spyOn(Date, 'now');
  const start = 1_800_000_000_000;
  clock.mockReturnValue(start);
  /* The newer one runs for twenty minutes. */
  publishes(ids.build2, 'pending');
  const first = await turn(async () => {
    clock.mockReturnValue(start + 20 * 60_000);
    return late('mouse');
  }, start);
  expect(await turn(async () => passes(), start + 21 * 60_000)).not.toBe(first);
  clock.mockRestore();
});

it('starts no upload while a publish runs, and lets it give way to a release', async () => {
  const { deps, publishes } = world();
  deps.db.update(schema.builds).set({ jobId: null }).run();
  const upload = vi.fn(async (giveWay: () => boolean) => String(giveWay()));
  const turn = () => inputCheckTurn(deps, async () => {}, undefined, undefined, undefined, upload);
  expect(await turn()).toBe('false');
  publishes(null, 'pending', new Date().toISOString());
  expect(await turn()).toBeUndefined();
  const wanted = world();
  wanted.deps.db.update(schema.builds).set({ jobId: null }).run();
  const meanwhile = async (giveWay: () => boolean) => {
    wanted.add(ids.build2);
    wanted.publishes(ids.build2, 'pending');
    return String(giveWay());
  };
  expect(await inputCheckTurn(wanted.deps, async () => {}, undefined, undefined, undefined, meanwhile)).toBe('true');
});

it('plays nothing first for a private game that was taken off the list', async () => {
  const { deps, publishes, turn } = world();
  publishes(ids.build, 'skipped_private');
  deps.db.update(schema.games).set({ delistedAt: '2027-01-01' }).run();
  expect(await turn(async () => passes())).toBeUndefined();
});

it('stops a run only when a part is lost and the place is wanted', async () => {
  const file = join(testTempDir('ogm-input-run-'), 'inputs.json');
  let wanted = true;
  const stop = vi.fn();
  const end = watchRun(file, () => wanted, stop, 5);
  const write = (results: unknown) => writeFileSync(file, JSON.stringify(results));
  await later(30);
  write([{ id: 'mouse', verdict: 'fail', reason: 'nothing moved' }]);
  await later(30);
  expect(stop).not.toHaveBeenCalled();
  wanted = false;
  write([{ id: 'mouse', verdict: 'fail', reason: 'nothing moved', final: true }]);
  await later(30);
  expect(stop).not.toHaveBeenCalled();
  wanted = true;
  await vi.waitFor(() => expect(stop).toHaveBeenCalled());
  end();
});
