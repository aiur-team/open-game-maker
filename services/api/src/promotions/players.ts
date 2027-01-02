import { schema } from '@ogm/db';
import { buildDir } from '@ogm/games-host/layout';
import { eq } from 'drizzle-orm';

import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { noteAttention } from '../builds/attention.js';
import { mayUseCdn } from '../builds/cdn-games.js';
import { PublishFailure, uploadBuildObjects } from '../builds/publish-failure.js';
import { cleared, playersHad } from '../input-checks/gate.js';
import { FsBaseDocSource, type BaseDocSource } from '../design/base-doc.js';
import { releaseCheck, releaseFailed } from '../releases/release-check-store.js';
import { listReleases } from '../releases/release-response.js';
import { holdForPlayers } from '../review-rounds/nobody-plays.js';
import { readBundle } from './bundle.js';
import { forgetSentListing, sendGameListing } from './listing.js';
import { verifiedManifest } from './manifest.js';

/*
 * Studio: brings the live version of each game to production (#4519), whoever released it and however: the app, a
 * script, a rollback, or the release check that went back a version. This is the only place that promotes the newest
 * version; `gm promote <game>` asks it. Production is asked what it serves and changes everything in one step, so a
 * failure leaves players on the version before.
 */

type Reason = 'unreachable' | 'files' | 'refused' | 'unknown_version' | 'unchecked';
/** Where the studio's live version of a game stands with players. `version` is the one they have, if that is known. */
export type PlayersVersion = {
  version?: string;
  state: 'live' | 'saving' | 'retrying' | 'held' | 'here';
  reason?: Reason;
};
type Progress = {
  releaseId: string;
  status: PlayersVersion;
  nextAt: number;
  failures: number;
  running?: Promise<void> | undefined;
};
type Served = { version: string };

class NotPromoted extends Error {
  constructor(
    readonly reason: Reason,
    detail: string,
  ) {
    super(detail);
  }
}

const TICK_MS = 5_000;
/** How often production is asked again about a version that is there: an operator may have gone back by hand. */
const RECHECK_MS = 60_000;
const RETRY_MS = 30_000;
const LONGEST_RETRY_MS = 5 * 60_000;
/** With this many failures in a row, some two minutes, the operator hears about it. */
const REPORT_AFTER = 3;

const progress = new WeakMap<AppDeps, Map<string, Progress>>();

/** The production server, when this studio has one: the same condition as for the list of games. */
function production({ config }: AppDeps): { url: string; token: string } | undefined {
  const { identitySource, prodApiUrl: url, promotionToken: token } = config;
  return identitySource === 'prod' && url && token ? { url, token } : undefined;
}

/** The game's live release, if its versions go to production: the rule of the asset CDN, and never a failed one. */
function releaseForPlayers(deps: AppDeps, gameId: string) {
  if (!mayUseCdn(deps.db, gameId, 'build')) return undefined;
  const { games, releases } = schema;
  const row = deps.db
    .select({ release: releases })
    .from(games)
    .innerJoin(releases, eq(releases.id, games.publishedReleaseId))
    .where(eq(games.id, gameId))
    .get();
  if (!row || releaseFailed(deps, row.release.id) || releaseCheck(deps, row.release.buildId) === 'failed')
    return undefined;
  return row.release;
}

/** Whether players get this game's versions from another server than this one. */
export const goesToProduction = (deps: AppDeps, gameId: string): boolean =>
  production(deps) !== undefined && mayUseCdn(deps.db, gameId, 'build');

export function playersVersion(deps: AppDeps, gameId: string): PlayersVersion | undefined {
  if (!production(deps)) return undefined;
  const release = releaseForPlayers(deps, gameId);
  if (!release) return { state: 'here' };
  const known = progress.get(deps)?.get(gameId);
  if (known?.releaseId === release.id) return known.status;
  return { state: 'saving', ...(known?.status.version ? { version: known.status.version } : {}) };
}

async function ask(deps: AppDeps, path: string, init: RequestInit = {}): Promise<unknown> {
  const { url, token } = production(deps)!;
  const response = await fetch(new URL(path, url), {
    // Production looks at the files of the version before it answers.
    signal: AbortSignal.timeout(120_000),
    ...init,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
  }).catch((error: unknown) => {
    throw new NotPromoted('unreachable', (error as Error).message);
  });
  const body = (await response.json().catch(() => ({}))) as { error?: string; message?: string };
  if (response.ok) return body;
  const detail = [response.status, body.error, body.message].filter(Boolean).join(' ');
  if (body.error === 'input_check_required') throw new NotPromoted('unchecked', detail);
  if (body.error === 'build_not_verified') throw new NotPromoted('files', detail);
  throw new NotPromoted(response.status >= 500 ? 'unreachable' : 'refused', detail);
}

const served = async (deps: AppDeps, gameId: string) =>
  ((await ask(deps, `/internal/promotions?gameId=${encodeURIComponent(gameId)}`)) as { history: Served[] }).history;

/** Studio: gives the game to `ownerId` on production (#4676). */
export const sendOwner = (deps: AppDeps, gameId: string, ownerId: string) =>
  sendOwnership(deps, 'owner', { gameId, ownerId }, 'ownerId');

/** Studio: adds or removes a further owner on production (#5063). */
export const sendFurtherOwner = (deps: AppDeps, gameId: string, userId: string, owns: boolean) =>
  sendOwnership(deps, 'further-owner', { gameId, userId, owns }, 'owns');

/** Production answers with what it set, or null without the game. Throws when it refuses or does not answer. */
async function sendOwnership<Body extends object>(
  deps: AppDeps,
  path: string,
  body: Body,
  set: keyof Body & string,
): Promise<'has_it' | 'no_game' | 'none'> {
  if (!production(deps)) return 'none';
  try {
    const answer = (await ask(deps, `/internal/promotions/${path}`, {
      method: 'PUT',
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    })) as Record<string, unknown>;
    if (answer[set] === body[set]) return 'has_it';
    if (answer[set] === null) return 'no_game';
    throw new NotPromoted('refused', 'unexpected answer');
  } catch (error) {
    if (!(error instanceof NotPromoted)) throw error;
    if (error.reason === 'unreachable') throw new HttpError(502, 'production_unreachable', error.message);
    throw new HttpError(409, 'production_refused', error.message);
  }
}

async function upload(deps: AppDeps, gameId: string, buildId: string): Promise<string> {
  try {
    await uploadBuildObjects(deps, buildDir(deps.config.gamesRoot, gameId, buildId), gameId, buildId);
  } catch (error) {
    if (error instanceof PublishFailure) throw new NotPromoted('files', error.message);
    throw error;
  }
  const sha = verifiedManifest(deps.config.gamesRoot, gameId, buildId);
  if (!sha) throw new NotPromoted('files', 'build_has_no_manifest');
  return sha;
}

/** Tells the operator once about a release, also after a restart. */
async function report(deps: AppDeps, gameId: string, releaseId: string, text: string): Promise<void> {
  const reported = { key: `promotion-reported:${gameId}`, value: releaseId };
  const { appMeta } = schema;
  if (deps.db.select().from(appMeta).where(eq(appMeta.key, reported.key)).get()?.value === releaseId) return;
  deps.db
    .insert(appMeta)
    .values(reported)
    .onConflictDoUpdate({ target: appMeta.key, set: { value: releaseId } })
    .run();
  await noteAttention(deps, `promotion: release ${releaseId} of ${gameId} ${text}`);
}

/** One look at one game. */
async function bring(deps: AppDeps, source: BaseDocSource, state: Progress, gameId: string) {
  const release = releaseForPlayers(deps, gameId);
  if (!release || release.id !== state.releaseId) return;
  const history = await served(deps, gameId);
  const version = history[0]?.version;
  state.status = { ...state.status, ...(version ? { version } : {}) };
  if (version === release.version) {
    state.status = { state: 'live', version };
    return;
  }
  // Players have another version, so whatever goes wrong from here on, this one is not live.
  if (state.status.state === 'live') state.status = { ...state.status, state: 'saving' };
  const here = listReleases(deps, gameId);
  const there = here.find((row) => row.version === version);
  // Players have a version that this studio never made: its database is a copy or an older one.
  const foreign = version !== undefined && !there;
  // The studio's version was there, and somebody went back from it with `gm promote`.
  const wentBack = there && there.seq < release.seq && history.some((row) => row.version === release.version);
  if (foreign || wentBack) {
    if (state.status.state !== 'held')
      deps.log({ event: 'promotion_held', gameId, version: release.version, serves: version });
    state.status = { state: 'held', version, ...(foreign ? { reason: 'unknown_version' } : {}) };
    if (foreign)
      await report(deps, gameId, release.id, `is held: players have ${version}, which this studio does not know`);
    return;
  }

  const { buildId } = release;
  // Players may be going back to a version they had, which nothing about the check stops.
  const had = history.some((row) => row.version === release.version) || playersHad(deps, gameId, buildId, release.id);
  if (!had && !cleared(deps, buildId)) throw new NotPromoted('unchecked', 'input_check_required');
  // Another version went live, or the game went private, while this one was being prepared.
  const moved = () => releaseForPlayers(deps, gameId)?.id !== release.id;
  // Production's own list: a save on a build that still waits is a second version of it here, and nobody has it there.
  const servedBefore = history.some((row) => here.find(({ version }) => version === row.version)?.buildId === buildId);
  const send = async (manifestSha: string) => {
    const game = deps.db.select().from(schema.games).where(eq(schema.games.id, gameId)).get()!;
    const bundle = await readBundle(deps, source, game, release.version);
    // An approved edit waits until nobody plays (#5324). This looks again in a minute.
    if (!servedBefore && (await holdForPlayers(deps, game, buildId))) {
      // Whatever kept it back before is over; now it waits for the players alone.
      state.status = { state: 'saving', ...(version && { version }) };
      return false;
    }
    if (moved()) return false;
    const { changelog } = here.find((row) => row.id === release.id)!;
    const notes = [changelog.summary, ...changelog.items.map(({ text }) => `- ${text}`)].filter(Boolean).join('\n');
    const body = {
      ...{ gameId, version: release.version, manifestSha, bundle, notes: notes.slice(0, 4000) },
      idempotencyKey: `${gameId}:${release.version}:${manifestSha}`,
    };
    try {
      await ask(deps, '/internal/promotions', { method: 'POST', body: JSON.stringify(body) });
    } finally {
      // The bundle carries the game's settings along, and an answer that is lost may still have been a yes. A change made
      // meanwhile, such as going private, has to be sent after it.
      forgetSentListing(deps);
    }
    return true;
  };
  const uploadAndSend = async () => !moved() && send(await upload(deps, gameId, buildId));
  const manifestSha = verifiedManifest(deps.config.gamesRoot, gameId, buildId);
  const sent = await (manifestSha ? send(manifestSha) : uploadAndSend()).catch(async (error: unknown) => {
    // The store failed when the version was released, or cleaned the files up since.
    if (!(error instanceof NotPromoted) || error.reason !== 'files' || !manifestSha) throw error;
    return uploadAndSend();
  });
  if (!sent) return;
  deps.log({ event: 'version_promoted', gameId, version: release.version });
  state.status = { state: 'live', version: release.version };
  await sendGameListing(deps).catch(() => undefined);
  // The loop may have sent a newer list that arrived before this one.
  forgetSentListing(deps);
}

async function run(deps: AppDeps, source: BaseDocSource, state: Progress, gameId: string) {
  try {
    await bring(deps, source, state, gameId);
    state.failures = 0;
    state.nextAt = Date.now() + RECHECK_MS;
  } catch (error) {
    state.failures += 1;
    const reason = error instanceof NotPromoted ? error.reason : 'refused';
    const detail = (error as Error).message;
    // A version that players have stays "live" while production does not answer.
    if (state.status.state !== 'live')
      state.status = { ...state.status, state: reason === 'unchecked' ? 'held' : 'retrying', reason };
    state.nextAt = Date.now() + Math.min(RETRY_MS * 2 ** (state.failures - 1), LONGEST_RETRY_MS);
    deps.log({ event: 'promotion_failed', gameId, releaseId: state.releaseId, reason, detail });
    if (state.failures >= REPORT_AFTER && state.status.state !== 'live')
      await report(deps, gameId, state.releaseId, `has not reached players (${detail}); trying again`).catch(
        (failure: unknown) => deps.log({ event: 'promotion_not_reported', gameId, detail: (failure as Error).message }),
      );
  }
}

function start(deps: AppDeps, source: BaseDocSource, gameId: string, now = false): Promise<void> {
  const release = releaseForPlayers(deps, gameId);
  if (!release) return Promise.resolve();
  const games = progress.get(deps) ?? new Map<string, Progress>();
  progress.set(deps, games);
  const before = games.get(gameId);
  // One at a time: production must never get an older version after a newer one.
  if (before?.running) return before.running;
  const moved = before?.releaseId !== release.id;
  if (!now && !moved && before!.nextAt > Date.now()) return Promise.resolve();
  const { version } = before?.status ?? {};
  const state: Progress = moved
    ? { releaseId: release.id, status: { state: 'saving', ...(version ? { version } : {}) }, nextAt: 0, failures: 0 }
    : before!;
  games.set(gameId, state);
  state.running = run(deps, source, state, gameId).finally(() => {
    state.running = undefined;
  });
  return state.running;
}

/** For `gm promote`: brings the live version to production now and says how that went. */
export async function promoteNow(deps: AppDeps, gameId: string): Promise<PlayersVersion | undefined> {
  if (!production(deps)) return undefined;
  const source = new FsBaseDocSource(deps.config.gamesRoot);
  // What is running already may be about the version before.
  await progress.get(deps)?.get(gameId)?.running;
  await start(deps, source, gameId, true);
  return playersVersion(deps, gameId);
}

export function startPlayersVersions(deps: AppDeps, intervalMs = TICK_MS): { stop: () => void } {
  const source = new FsBaseDocSource(deps.config.gamesRoot);
  const look = () => {
    if (!production(deps)) return;
    for (const { id } of deps.db.select({ id: schema.games.id }).from(schema.games).all()) void start(deps, source, id);
  };
  look();
  const timer = setInterval(look, intervalMs);
  return { stop: () => clearInterval(timer) };
}
