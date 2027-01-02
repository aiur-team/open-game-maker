/** Whether a copy of a game would go through, said before anyone presses Fork (#5161). */
import { stat } from 'node:fs/promises';
import { join } from 'node:path';

import { PROVENANCE_GRANTS_DIR } from '@ogm/asset-cards';
import { ROOT_GAME_PATH } from '@ogm/contracts';
import type { Actor } from '@ogm/policy';

import type { AppDeps } from '../app/types.js';
import { mayCreateRepository } from '../game-source/commit-reads.js';
import type { GameRow } from '../games/games.js';
import type { RightsReason } from '../releases/rights.js';
import type { ReleaseRuntime } from '../releases/service.js';
import { requireRelease } from './fork-source.js';
import { findForksGame, forkRefusal } from './forkable.js';

export type CopyCheck =
  | { state: 'checking' | 'unavailable' }
  /** `files`: what is in the way, for who can do something about it. */
  | { state: 'ready'; refusal: string | null; files?: string[] };

type Build = ReturnType<typeof requireRelease>['build'];
type Rights = { reasons?: RightsReason[]; at: number };
type Kept = {
  rights: Map<string, Rights>;
  running: Set<string>;
  last: Promise<unknown>;
  create?: { allowed: boolean; at: number };
};

/** An asset's rights can change anywhere on the host, so an older answer is read again, and stands meanwhile. */
const RIGHTS_MS = 10 * 60_000;
/** After a check that could not run, the next one waits this long. */
const FAILED_MS = 60_000;
/** The page asks every few seconds while the rights are read. */
const CREATE_MS = 15_000;
const MOST_FILES = 20;

const kept = new WeakMap<AppDeps, Kept>();
function keptFor(deps: AppDeps): Kept {
  const found = kept.get(deps) ?? { rights: new Map(), running: new Set(), last: Promise.resolve() };
  kept.set(deps, found);
  return found;
}

/** What the answer is about: the files, the game they belong to, and the grants the host holds for it. */
async function keyOf(deps: AppDeps, game: GameRow, build: Build): Promise<string> {
  const folder = /^games\/([a-z0-9][a-z0-9-]*)$/u.exec(game.githubPath ?? '')?.[1];
  const { assetsRoot } = deps.config;
  const grants =
    folder && assetsRoot
      ? await stat(join(assetsRoot, PROVENANCE_GRANTS_DIR, `${folder}.json`)).then(
          ({ mtimeMs }) => mtimeMs,
          () => 0,
        )
      : 0;
  return JSON.stringify([build.artifactPath, game.githubPath, grants]);
}

/** The rights check of a copy. The press and the answer before it both come from here, so they cannot disagree. */
export async function checkCopyRights(
  deps: AppDeps,
  runtime: ReleaseRuntime,
  game: GameRow,
  build: Build,
  visibility: 'public' | 'private',
): Promise<RightsReason[]> {
  const key = await keyOf(deps, game, build);
  const reasons = await runtime.checkRights(build.artifactPath, visibility, game.githubPath);
  if (visibility === 'private') keptFor(deps).rights.set(key, { reasons, at: runtime.now().getTime() });
  return reasons;
}

/** Reads the rights in the background, one game after the other: a large one takes a minute of a whole core. */
function readRights(deps: AppDeps, runtime: ReleaseRuntime, key: string, game: GameRow, build: Build): void {
  const store = keptFor(deps);
  if (store.running.has(key)) return;
  store.running.add(key);
  store.last = store.last
    .then(() => checkCopyRights(deps, runtime, game, build, 'private'))
    .catch((error: unknown) => {
      deps.log({ event: 'copy_check_failed', gameId: game.id, error: error instanceof Error ? error.name : 'unknown' });
      /* An earlier answer stands until the next try. */
      const { reasons } = store.rights.get(key) ?? {};
      const at = runtime.now().getTime();
      store.rights.set(key, reasons ? { reasons, at: at - RIGHTS_MS + FAILED_MS } : { at });
    })
    .finally(() => store.running.delete(key));
}

/** A game in a repository of its own needs one for its copy too, in the instance's account. */
async function canHaveRepository(deps: AppDeps, runtime: ReleaseRuntime, game: GameRow): Promise<boolean> {
  if (game.githubPath !== ROOT_GAME_PATH) return true;
  const store = keptFor(deps);
  const at = runtime.now().getTime();
  if (!store.create || at - store.create.at > CREATE_MS)
    store.create = { allowed: await mayCreateRepository(deps, deps.config.instanceRepo.owner), at };
  return store.create.allowed;
}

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
  const { build } = requireRelease(deps, game.id, game.publishedReleaseId!);
  try {
    if (!(await canHaveRepository(deps, runtime, game))) return { state: 'ready', refusal: 'no_own_repository' };
  } catch {
    return { state: 'unavailable' };
  }
  const key = await keyOf(deps, game, build);
  const found = keptFor(deps).rights.get(key);
  const age = found ? runtime.now().getTime() - found.at : Infinity;
  if (age > (found?.reasons ? RIGHTS_MS : FAILED_MS)) readRights(deps, runtime, key, game, build);
  if (!found) return { state: 'checking' };
  if (!found.reasons) return { state: 'unavailable' };
  if (!found.reasons.length) return { state: 'ready', refusal: null };
  const told = game.ownerId === actor.userId || actor.platformRole === 'admin';
  const files = [...new Set(found.reasons.map(({ path, detail }) => path ?? detail))].slice(0, MOST_FILES);
  return { state: 'ready', refusal: 'rights', ...(told ? { files } : {}) };
}
