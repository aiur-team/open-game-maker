/** Whether a copy of a game would go through, said before anyone presses Fork (#5161). */
import { stat } from 'node:fs/promises';
import { join } from 'node:path';

import { PROVENANCE_GRANTS_DIR } from '@ogm/asset-cards';
import { ROOT_GAME_PATH } from '@ogm/contracts';
import type { Db } from '@ogm/db';
import type { Actor } from '@ogm/policy';

import type { AppDeps } from '../app/types.js';
import { readCopyPlace } from '../game-source/commit-reads.js';
import { isOwner, type GameRow } from '../games/games.js';
import type { RightsReason } from '../releases/rights.js';
import type { ReleaseRuntime } from '../releases/service.js';
import { requireRelease } from './fork-source.js';
import { findForksGame, forkRefusal } from './forkable.js';

export type CopyCheck =
  | { state: 'checking' | 'unavailable' }
  /** `files`: what is in the way, for who can do something about it. `again`: an old answer, read anew right now. */
  | { state: 'ready'; refusal: string | null; files?: string[]; again?: true };

type Source = ReturnType<typeof requireRelease>;
type Rights = { key: string; reasons?: RightsReason[]; at: number };
type Kept = {
  rights: Map<string, Rights>;
  places: Map<string, { sha: string; place: boolean; at: number }>;
  running: Set<string>;
  last: Promise<unknown>;
};

/** An asset's rights can change anywhere on the host, so an older answer is read again, and stands meanwhile. */
const RIGHTS_MS = 10 * 60_000;
/** After a check that could not run, the next one waits this long. */
const FAILED_MS = 60_000;
/** The page asks every few seconds while the rights are read. */
const PLACE_MS = 15_000;
const MOST_FILES = 20;

/** The newest answer of each game. */
const kept = new WeakMap<AppDeps, Kept>();
function keptFor(deps: AppDeps): Kept {
  const found = kept.get(deps) ?? { rights: new Map(), places: new Map(), running: new Set(), last: Promise.resolve() };
  kept.set(deps, found);
  return found;
}

/** A copy keeps the grants of its original only where the studio's makers share its assets. */
const grantsFolder = (deps: AppDeps, game: GameRow) =>
  deps.config.instanceAudience === 'private' ? game.githubPath : null;

/** What the answer is about: the files, the game they belong to, and the grants the host holds for it. */
async function keyOf(deps: AppDeps, game: GameRow, { build }: Source): Promise<string> {
  const path = grantsFolder(deps, game);
  const folder = /^games\/([a-z0-9][a-z0-9-]*)$/u.exec(path ?? '')?.[1];
  const { assetsRoot } = deps.config;
  const grants =
    folder && assetsRoot
      ? await stat(join(assetsRoot, PROVENANCE_GRANTS_DIR, `${folder}.json`)).then(
          ({ mtimeMs }) => mtimeMs,
          () => 0,
        )
      : 0;
  return JSON.stringify([build.artifactPath, path, grants]);
}

/** The rights check of a copy. The press and the answer before it both come from here, so they cannot disagree. */
export async function checkCopyRights(
  deps: AppDeps,
  runtime: ReleaseRuntime,
  game: GameRow,
  source: Source,
  visibility: 'public' | 'private',
): Promise<RightsReason[]> {
  const key = await keyOf(deps, game, source);
  const reasons = await runtime.checkRights(source.build.artifactPath, visibility, grantsFolder(deps, game));
  /* A press may copy an older release than the one Forks offers. */
  if (visibility === 'private' && source.release.id === game.publishedReleaseId)
    keptFor(deps).rights.set(game.id, { key, reasons, at: runtime.now().getTime() });
  return reasons;
}

/** Reads the rights in the background, one game after the other: a large one takes a minute of a whole core. */
function readRights(deps: AppDeps, runtime: ReleaseRuntime, key: string, game: GameRow, source: Source): void {
  const store = keptFor(deps);
  if (store.running.has(key)) return;
  store.running.add(key);
  store.last = store.last
    .then(() => checkCopyRights(deps, runtime, game, source, 'private'))
    .catch((error: unknown) => {
      deps.log({ event: 'copy_check_failed', gameId: game.id, error: error instanceof Error ? error.name : 'unknown' });
      /* An earlier answer stands until the next try. */
      const before = store.rights.get(game.id);
      const reasons = before?.key === key ? before.reasons : undefined;
      const at = runtime.now().getTime();
      store.rights.set(game.id, reasons ? { key, reasons, at: at - RIGHTS_MS + FAILED_MS } : { key, at });
    })
    .finally(() => store.running.delete(key));
}

/** A game in a repository of its own mostly needs one for its copy too, in the instance's account. */
async function hasPlace(deps: AppDeps, runtime: ReleaseRuntime, game: GameRow, sha: string): Promise<boolean> {
  if (game.githubPath !== ROOT_GAME_PATH) return true;
  const { places } = keptFor(deps);
  const at = runtime.now().getTime();
  const found = places.get(game.id);
  if (found?.sha === sha && at - found.at <= PLACE_MS) return found.place;
  const place = await readCopyPlace(deps, game.id, sha, deps.config.instanceRepo.owner);
  places.set(game.id, { sha, place, at });
  return place;
}

/** Who may see which files of the game stand in the way of a copy. */
export const seesFiles = (db: Db, game: GameRow, actor: Actor) =>
  isOwner(db, game, actor.userId) || actor.platformRole === 'admin';

/** Answers at once: while the rights of the release are still read, it says so and the caller asks again. */
export async function copyCheck(
  deps: AppDeps,
  runtime: ReleaseRuntime,
  gameId: string,
  actor: Actor,
): Promise<CopyCheck> {
  const game = findForksGame(deps, gameId, actor);
  const refusal = forkRefusal(deps, game, actor);
  if (refusal !== null) return { state: 'ready', refusal };
  const source = requireRelease(deps, game.id, game.publishedReleaseId!);
  try {
    if (!(await hasPlace(deps, runtime, game, source.foldSha))) return { state: 'ready', refusal: 'no_own_repository' };
  } catch {
    return { state: 'unavailable' };
  }
  const key = await keyOf(deps, game, source);
  const store = keptFor(deps);
  const newest = store.rights.get(game.id);
  const found = newest?.key === key ? newest : undefined;
  const age = found ? runtime.now().getTime() - found.at : Infinity;
  if (age > (found?.reasons ? RIGHTS_MS : FAILED_MS)) readRights(deps, runtime, key, game, source);
  const running = store.running.has(key);
  if (!found?.reasons) return { state: running ? 'checking' : 'unavailable' };
  const files = [...new Set(found.reasons.map(({ path, detail }) => path ?? detail))].slice(0, MOST_FILES);
  return {
    state: 'ready',
    refusal: files.length ? 'rights' : null,
    ...(files.length && seesFiles(deps.db, game, actor) ? { files } : {}),
    ...(running ? { again: true as const } : {}),
  };
}
