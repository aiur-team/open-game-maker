import { schema } from '@ogm/db';
import { buildDir } from '@ogm/games-host/layout';
import { eq } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { noteAttention } from '../builds/attention.js';
import { mayUseCdn } from '../builds/cdn-games.js';
import { PublishFailure, uploadBuildObjects } from '../builds/publish-failure.js';
import { FsBaseDocSource, type BaseDocSource } from '../design/base-doc.js';
import { releaseCheck, releaseFailed } from '../releases/release-check-store.js';
import { listReleases } from '../releases/release-response.js';
import { readBundle } from './bundle.js';
import { sendGameListing } from './listing.js';
import { verifiedManifest } from './manifest.js';

/*
 * Studio: brings the live version of each game to production (#4519), whoever released it and however: the app, a
 * script, a rollback, or the release check that went back a version. This is the only place that promotes the newest
 * version; `gm promote <game>` asks it. Production is asked what it serves and changes everything in one step, so a
 * failure leaves players on the version before.
 */

type Reason = 'unreachable' | 'files' | 'refused';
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
    ...init,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    // Production looks at the files of the version before it answers.
    signal: AbortSignal.timeout(120_000),
  }).catch((error: unknown) => {
    throw new NotPromoted('unreachable', (error as Error).message);
  });
  const body = (await response.json().catch(() => ({}))) as { error?: string; message?: string };
  if (response.ok) return body;
  const detail = [response.status, body.error, body.message].filter(Boolean).join(' ');
  if (body.error === 'build_not_verified') throw new NotPromoted('files', detail);
  throw new NotPromoted(response.status >= 500 ? 'unreachable' : 'refused', detail);
}

const served = async (deps: AppDeps, gameId: string) =>
  ((await ask(deps, `/internal/promotions?gameId=${encodeURIComponent(gameId)}`)) as { history: Served[] }).history;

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

/**
 * One look at one game. `asked`: an operator wants the studio's version there, also after production was put back to an
 * earlier one by hand.
 */
async function bring(deps: AppDeps, source: BaseDocSource, state: Progress, gameId: string, asked: boolean) {
  const release = releaseForPlayers(deps, gameId);
  if (!release || release.id !== state.releaseId) return;
  const history = await served(deps, gameId);
  const version = history[0]?.version;
  state.status = { ...state.status, ...(version ? { version } : {}) };
  if (version === release.version) {
    state.status = { state: 'live', version };
    return;
  }
  const here = listReleases(deps, gameId);
  const there = here.find((row) => row.version === version);
  // Players have a version that this studio never made: its database is a copy or an older one.
  const foreign = version !== undefined && !there;
  // The studio's version was there, and somebody went back from it with `gm promote`.
  const wentBack = there && there.seq < release.seq && history.some((row) => row.version === release.version);
  if ((foreign || wentBack) && !asked) {
    if (state.status.state !== 'held')
      deps.log({ event: 'promotion_held', gameId, version: release.version, serves: version });
    state.status = { state: 'held', version };
    return;
  }

  const { buildId } = release;
  const send = async (manifestSha: string) => {
    const game = deps.db.select().from(schema.games).where(eq(schema.games.id, gameId)).get()!;
    const bundle = await readBundle(deps, source, game, release.version);
    // Another version went live, or the game went private, while this one was being prepared.
    if (releaseForPlayers(deps, gameId)?.id !== release.id) return false;
    const { changelog } = here.find((row) => row.id === release.id)!;
    const notes = [changelog.summary, ...changelog.items.map(({ text }) => `- ${text}`)].filter(Boolean).join('\n');
    const body = {
      ...{ gameId, version: release.version, manifestSha, bundle, notes: notes.slice(0, 4000) },
      idempotencyKey: `${gameId}:${release.version}:${manifestSha}`,
    };
    await ask(deps, '/internal/promotions', { method: 'POST', body: JSON.stringify(body) });
    return true;
  };
  const manifestSha = verifiedManifest(deps.config.gamesRoot, gameId, buildId);
  const sent = await send(manifestSha ?? (await upload(deps, gameId, buildId))).catch(async (error: unknown) => {
    // The store failed when the version was released, or cleaned the files up since.
    if (!(error instanceof NotPromoted) || error.reason !== 'files' || !manifestSha) throw error;
    return send(await upload(deps, gameId, buildId));
  });
  if (!sent) return;
  deps.log({ event: 'version_promoted', gameId, version: release.version });
  state.status = { state: 'live', version: release.version };
  // The bundle carried the game's settings along: send the newest ones after it, or a change made meanwhile is lost.
  await sendGameListing(deps).catch(() => undefined);
}

async function run(deps: AppDeps, source: BaseDocSource, state: Progress, gameId: string, asked: boolean) {
  try {
    await bring(deps, source, state, gameId, asked);
    state.failures = 0;
    state.nextAt = Date.now() + RECHECK_MS;
  } catch (error) {
    state.failures += 1;
    const reason = error instanceof NotPromoted ? error.reason : 'refused';
    const detail = (error as Error).message;
    // A version that players have stays "live" while production does not answer.
    if (state.status.state !== 'live') state.status = { ...state.status, state: 'retrying', reason };
    state.nextAt = Date.now() + Math.min(RETRY_MS * 2 ** (state.failures - 1), LONGEST_RETRY_MS);
    deps.log({ event: 'promotion_failed', gameId, releaseId: state.releaseId, reason, detail });
    if (state.failures === REPORT_AFTER && state.status.state !== 'live')
      await noteAttention(
        deps,
        `promotion: release ${state.releaseId} of ${gameId} has not reached players (${detail}); trying again`,
      );
  }
}

function start(deps: AppDeps, source: BaseDocSource, gameId: string, asked = false): Promise<void> {
  const release = releaseForPlayers(deps, gameId);
  if (!release) return Promise.resolve();
  const games = progress.get(deps) ?? new Map<string, Progress>();
  progress.set(deps, games);
  const before = games.get(gameId);
  // One at a time: production must never get an older version after a newer one.
  if (before?.running) return before.running;
  const moved = before?.releaseId !== release.id;
  if (!asked && !moved && before!.nextAt > Date.now()) return Promise.resolve();
  const { version } = before?.status ?? {};
  const state: Progress = moved
    ? { releaseId: release.id, status: { state: 'saving', ...(version ? { version } : {}) }, nextAt: 0, failures: 0 }
    : before!;
  games.set(gameId, state);
  state.running = run(deps, source, state, gameId, asked).finally(() => {
    state.running = undefined;
  });
  return state.running;
}

/** For `gm promote`: brings the live version to production now and says how that went. */
export async function promoteNow(deps: AppDeps, gameId: string): Promise<PlayersVersion | undefined> {
  if (!production(deps)) return undefined;
  const source = new FsBaseDocSource(deps.config.gamesRoot);
  // What is running already may be about the version before, or may leave a version that was put back by hand.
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
