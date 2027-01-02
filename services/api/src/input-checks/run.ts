import { spawn, type ChildProcess } from 'node:child_process';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { setPriority } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildDir } from '@ogm/games-host/layout';

import type { AppDeps } from '../app/types.js';
import { noteAttention } from '../builds/attention.js';
import { holdOf } from '../releases/build-hold.js';
import { ReleaseError } from '../releases/errors.js';
import { uploadRecord } from '../uploads/store.js';
import { proofOf, storeProof } from './gate.js';
import { countTry, forgetTries, keepParts, partsPassed, triesOf } from './kept.js';
import { nextInputCheck, publishRuns } from './queue.js';
import { buildFilesHash, type InputProof } from './record.js';

type Results = NonNullable<InputProof['results']>;
type PlayOptions = {
  /** The parts to play; without it all of them. */
  only?: readonly string[];
  /** Whether a run in which a part did not pass should stop, because another build waits for its place. */
  giveWay?: () => boolean;
};
/** Plays the files in `dist` and answers what it found. Tests put their own in its place. */
export type PlayInputs = (
  deps: AppDeps,
  dist: string,
  out: string,
  alone?: boolean,
  options?: PlayOptions,
) => Promise<Results>;

/** As the runner writes it: `final` is a part that did not pass, other than a failure that is to be played again. */
type Found = Results[number] & { final?: boolean };
/** What a run found, also one that stopped early or crashed: a failure still to be played again says nothing yet. */
export const foundSoFar = (results: readonly Found[]): Results =>
  results.map((result) =>
    result.verdict === 'fail' && !result.final ? { ...result, verdict: 'inconclusive' as const } : result,
  );

/**
 * Lets a run give way once between two tries, and remembers that it did. Without that limit two slow builds could stop
 * each other for good; if it counted as a try, a good build could use them all up without ever being played to its end.
 */
export function oneWay(
  before: boolean | undefined,
  wanted: (() => boolean) | undefined,
): { giveWay?: () => boolean; gave: () => boolean } {
  let gave = false;
  return { ...(wanted && !before && { giveWay: () => (gave ||= wanted()) }), gave: () => gave };
}

const LOOK_MS = 5_000;
/** Calls `stop` once the results in `file` hold a part that did not pass and the place is wanted. */
export function watchRun(file: string, giveWay: () => boolean, stop: () => void, everyMs = LOOK_MS): () => void {
  const timer = setInterval(() => {
    void readFile(file, 'utf8')
      .then((text) => (JSON.parse(text) as Found[]).some(({ final }) => final) && giveWay() && stop())
      /* Not there yet, or half written: the next look reads it. */
      .catch(() => undefined);
  }, everyMs);
  return () => clearInterval(timer);
}

const RUN_MS = 3 * 60 * 60_000;
/** Nothing under a dot folder is ever served. The pictures of a build that failed stay for whoever fixes it. */
export const picturesOf = (deps: AppDeps, buildId: string) => join(deps.config.gamesRoot, '.input-checks', buildId);

let playing: ChildProcess | undefined;
/** APIs that are about to stop: a run that one cut off is no try. */
const stopping = new WeakSet<AppDeps>();
export const isStopping = (deps: AppDeps): boolean => stopping.has(deps);
/** An API that stops takes its check along; the next one starts it again. */
export const stopPlaying = (deps: AppDeps): void => {
  stopping.add(deps);
  playing?.kill();
};

/**
 * Runs a command in a network of its own that holds nothing but itself: code from outside then reaches no service of
 * this host and nothing beyond it (#4698). Where the host cannot make one, nothing runs, and the build is not played.
 */
const ALONE = ['--map-current-user', '--keep-caps', '-n', 'sh', '-c', 'ip link set lo up && exec "$@"', 'sh'];

/** What the browsers need to start, and none of the keys that the API was given. */
const bareEnv = () =>
  Object.fromEntries(
    ['PATH', 'HOME', 'LANG', 'TMPDIR', 'PLAYWRIGHT_BROWSERS_PATH', 'XDG_CACHE_HOME', 'XDG_RUNTIME_DIR'].flatMap(
      /* eslint-disable-next-line no-restricted-properties -- passed on by name, not read as a setting */
      (name) => (process.env[name] === undefined ? [] : [[name, process.env[name]]]),
    ),
  );

/** `alone`: the game's own page server is all that the browsers can reach. */
export const playInBrowsers: PlayInputs = async (deps, dist, out, alone = false, { only, giveWay } = {}) => {
  const { acquireSlot, INPUT_CHECK_RESULT } = await import('@ogm/gm-verify');
  const slot = await acquireSlot();
  try {
    const file = join(out, INPUT_CHECK_RESULT);
    const runner = fileURLToPath(import.meta.resolve('@ogm/gm-verify/app-capture/input-check'));
    await new Promise<void>((resolve, reject) => {
      const args = [runner, out, JSON.stringify({ dist, software: false, sandbox: alone, only })];
      const [command, given] = alone ? ['unshare', [...ALONE, process.execPath, ...args]] : [process.execPath, args];
      const child = spawn(command, given, {
        ...{ stdio: 'ignore', timeout: RUN_MS },
        ...(alone ? { env: bareEnv() } : {}),
      });
      playing = child;
      // Players and the API come first.
      if (child.pid) setPriority(child.pid, 10);
      const unwatch = giveWay && watchRun(file, giveWay, () => child.kill());
      child.once('error', reject);
      child.once('close', () => {
        unwatch?.();
        playing = undefined;
        resolve();
      });
    });
    return foundSoFar(JSON.parse(await readFile(file, 'utf8')) as Found[]);
  } finally {
    slot.release();
  }
};

/**
 * Plays a build and signs what happened. What is signed comes from this server's own run and nowhere else: no route
 * takes a result. A run that did not finish, or that the host could not play, leaves no record.
 */
export async function runInputCheck(
  deps: AppDeps,
  build: { gameId: string; buildId: string },
  play: PlayInputs = playInBrowsers,
  giveWay?: () => boolean,
): Promise<'passed' | 'failed' | 'inconclusive'> {
  const { gameId, buildId } = build;
  const { inputVerdict, INPUT_CASE_IDS, INPUT_CHECK_VERSION } = await import('@ogm/gm-verify');
  const dist = buildDir(deps.config.gamesRoot, gameId, buildId);
  const files = buildFilesHash(deps, gameId, buildId);
  const out = picturesOf(deps, buildId);
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  const alone = uploadRecord(deps, buildId) !== undefined;
  /* Only what has not passed yet with these files is played. */
  const before = partsPassed(deps, buildId, files, INPUT_CHECK_VERSION);
  const only = before.length ? INPUT_CASE_IDS.filter((part) => !before.some(({ id }) => id === part)) : undefined;
  const found = (await play(deps, dist, out, alone, { ...(only && { only }), ...(giveWay && { giveWay }) })).map(
    ({ id, verdict, reason }) => ({ id, verdict, reason: reason.slice(0, 400) }),
  );
  const results = [...before.filter(({ id }) => !found.some((result) => result.id === id)), ...found];
  const verdict = inputVerdict(results);
  const { open } = stateOf(deps);
  open.set(buildId, results);
  if (files !== buildFilesHash(deps, gameId, buildId)) return 'inconclusive';
  const passed = verdict === 'pass';
  /* With a pass the next check, which somebody asks for, plays everything again. */
  keepParts(deps, build, files, INPUT_CHECK_VERSION, passed ? [] : results);
  if (verdict === 'inconclusive') return 'inconclusive';
  open.delete(buildId);
  storeProof(deps, {
    ...{ kind: 'check', gameId, buildId, files, passed, results },
    at: new Date().toISOString(),
    version: INPUT_CHECK_VERSION,
  });
  deps.log({ event: passed ? 'input_check_passed' : 'input_check_failed', gameId, buildId });
  if (passed) await rm(out, { recursive: true, force: true });
  return passed ? 'passed' : 'failed';
}

/** How long a build that the host could not play waits for the next try, and how often it is tried by itself. */
const AGAIN_MS = 15 * 60_000;
const TRIES = 4;
/** A host can be busy all day. Then somebody has to know that releases wait for it. */
const TELL_AFTER_MS = 60 * 60_000;

type State = {
  asked: Set<string>;
  /** Why no check starts on this host now. */
  busyHost?: string | undefined;
  /** Since when a build waits for that, and whether somebody was told. */
  held?: { since: number; told: boolean } | undefined;
  /** A turn is under way; `running` is the build it plays. */
  busy?: boolean;
  /** Of the check, once a turn has read it. */
  version?: number;
  running?: string;
  /** What a run without a result found, so that a person who looks knows which way of playing and which buttons. */
  open: Map<string, Results>;
  /** Why the release that waited was refused all the same. */
  refused: Map<string, string[]>;
};
const states = new WeakMap<AppDeps, State>();
const stateOf = (deps: AppDeps): State => {
  const known = states.get(deps) ?? { asked: new Set(), open: new Map(), refused: new Map() };
  states.set(deps, known);
  return known;
};

/** Asks for a check of this build now, also one that failed or that the host could not play. */
export function askInputCheck(deps: AppDeps, buildId: string): void {
  stateOf(deps).asked.add(buildId);
  forgetTries(deps, buildId);
}

export const noteRefused = (deps: AppDeps, buildId: string, errors: string[]): void =>
  void stateOf(deps).refused.set(buildId, errors);

export function inputCheckStatus(deps: AppDeps, buildId: string) {
  const { asked, running, refused, busyHost } = stateOf(deps);
  const waits = busyHost ? { reason: busyHost } : {};
  if (running === buildId) return { state: 'checking' as const };
  if (asked.has(buildId)) return { state: 'checking' as const, ...waits };
  const proof = proofOf(deps, 'check', buildId);
  if (proof)
    return {
      state: proof.passed ? ('passed' as const) : ('failed' as const),
      results: proof.results ?? [],
      errors: refused.get(buildId) ?? [],
    };
  const tries = triesOf(deps, buildId, stateOf(deps).version);
  const given = (tries?.times ?? 0) >= TRIES;
  const results = stateOf(deps).open.get(buildId) ?? tries?.results;
  const found = results ? { results } : {};
  return given ? { state: 'not_playable_here' as const, ...found } : { state: 'waiting' as const, ...waits, ...found };
}

/** Releases that still wait although their build was played: the API stopped in between, or making one threw. */
function leftWaiting(deps: AppDeps): { gameId: string; buildId: string }[] {
  return deps.sqlite
    .prepare<[], { gameId: string; buildId: string; newest: 0 | 1 | null }>(
      `SELECT DISTINCT p.game_id AS gameId, p.build_id AS buildId, br.latest_build_id = b.id AS newest
       FROM publish_checks p JOIN builds b ON b.id = p.build_id JOIN branches br ON br.id = b.branch_id
       WHERE p.publish_result = 'pending'`,
    )
    .all()
    .filter(({ buildId, newest }) => {
      const proof = proofOf(deps, 'check', buildId);
      /* A held build that passed waits for a person, until a newer one takes its place. */
      return proof && !(proof.passed && newest && holdOf(deps, buildId));
    });
}

/** One build at a time. `done` goes on with whatever waited for it. */
export async function inputCheckTurn(...given: Parameters<typeof oneTurn>): Promise<string | undefined> {
  const state = stateOf(given[0]);
  if (state.busy) return undefined;
  state.busy = true;
  try {
    return await oneTurn(...given);
  } finally {
    state.busy = false;
  }
}

async function oneTurn(
  deps: AppDeps,
  done: (gameId: string, buildId: string) => Promise<unknown>,
  play?: PlayInputs,
  now = Date.now(),
  tooBusy: () => string | undefined = () => undefined,
  /** What to play when no build waits. */
  otherwise: (giveWay: () => boolean) => Promise<string | undefined> = async () => undefined,
): Promise<string | undefined> {
  const state = stateOf(deps);
  for (const { gameId, buildId } of leftWaiting(deps))
    await done(gameId, buildId).catch((error: unknown) =>
      deps.log({ event: 'waiting_release_error', gameId, buildId, reason: (error as Error).message }),
    );
  const { INPUT_CHECK_VERSION } = await import('@ogm/gm-verify');
  state.version = INPUT_CHECK_VERSION;
  const began = Date.now();
  /* A run can take an hour: what it ends with is counted from its end. */
  const clock = () => now + Date.now() - began;
  const rests = ({ buildId }: { buildId: string }) => {
    const tries = triesOf(deps, buildId, INPUT_CHECK_VERSION);
    return tries !== undefined && (tries.times >= TRIES || clock() - tries.at < AGAIN_MS);
  };
  /* Once a part did not pass, a run makes room for another build that a release waits for. */
  const wantedBy = (own?: string) => () =>
    nextInputCheck(deps, (one) => one.buildId === own || rests(one), clock())?.rank === 0;
  state.busyHost = tooBusy();
  if (state.busyHost) {
    const waits = [...state.asked][0] ?? nextInputCheck(deps, rests, now)?.buildId;
    state.held = waits ? (state.held ?? { since: now, told: false }) : undefined;
    if (state.held && !state.held.told && now - state.held.since >= TELL_AFTER_MS) {
      state.held.told = true;
      await noteAttention(deps, `input check: build ${waits} waits for over an hour: ${state.busyHost}`);
    }
    return undefined;
  }
  state.held = undefined;
  const [first] = state.asked;
  const asked =
    first &&
    deps.sqlite
      .prepare<[string], { gameId: string; buildId: string }>(
        "SELECT game_id AS gameId, id AS buildId FROM builds WHERE id = ? AND status = 'tested' AND artifact = 'present'",
      )
      .get(first);
  const next = asked || nextInputCheck(deps, rests, now);
  if (first) state.asked.delete(first);
  if (!next) return publishRuns(deps, now) ? undefined : otherwise(wantedBy());
  const { buildId } = next;
  const way = oneWay(triesOf(deps, buildId, INPUT_CHECK_VERSION)?.gaveWay, wantedBy(buildId));
  state.running = buildId;
  try {
    const outcome = await runInputCheck(deps, next, play, way.giveWay);
    if (outcome === 'inconclusive') throw new ReleaseError('input_check_inconclusive', 409);
    forgetTries(deps, buildId);
    /* Still "checking" until the release that waited is made, so that whoever asks gets both answers at once. */
    await done(next.gameId, buildId);
  } catch (error) {
    if (stopping.has(deps)) return buildId;
    const gaveWay = way.gave();
    const found = { at: clock(), results: state.open.get(buildId), gaveWay };
    const times = countTry(deps, next, INPUT_CHECK_VERSION, found);
    if (times === TRIES && !gaveWay)
      await noteAttention(
        deps,
        `input check: build ${buildId} of ${next.gameId} could not be played here ${TRIES} times`,
      );
    deps.log({ event: 'input_check_not_played', buildId, reason: (error as Error).message.slice(0, 300) });
    return buildId;
  } finally {
    delete state.running;
  }
  return buildId;
}
