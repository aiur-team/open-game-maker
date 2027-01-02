import type { BoundaryVerdict, Build } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { and, eq } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { isImportedGame } from '../external-games/imported.js';
import { mayHoldGrantedFiles } from '../games/file-grants.js';
import type { GameRow } from '../games/games.js';
import type { RightsReason } from '../releases/rights.js';

export class ForkError extends Error {
  constructor(
    readonly code: string,
    readonly status: 403 | 404 | 409 | 422 | 502,
    readonly payload?:
      | { verdict: BoundaryVerdict }
      | { rights: RightsReason[] }
      | { error: string; terms: string }
      | { error: string; clashes: string[] },
  ) {
    super(code);
    this.name = 'ForkError';
  }
}

export type ForkResult = {
  game: {
    id: string;
    name: string;
    ownerId: string;
    visibility: 'public' | 'private';
    forkedFrom: { gameId: string; releaseId: string };
  };
  build: Build;
  release: null;
};

/**
 * A game made by someone else is copied only under recorded terms that allow it (#4714). The commit service also looks
 * at the files, for an import that this registry does not know as one.
 */
export function requireCopyTerms(deps: AppDeps, game: GameRow): void {
  if (game.copyTerms?.copies === 'forbidden')
    throw new ForkError('terms_forbid_copy', 403, { error: 'terms_forbid_copy', terms: game.copyTerms.reason });
  if (game.copyTerms === null && isImportedGame(deps.db, game)) throw new ForkError('terms_not_recorded', 409);
}

/** The release a fork copies. */
export function requireRelease(deps: AppDeps, sourceGameId: string, releaseId: string) {
  const release = deps.db
    .select()
    .from(schema.releases)
    .where(and(eq(schema.releases.id, releaseId), eq(schema.releases.gameId, sourceGameId)))
    .get();
  if (!release) throw new ForkError('release_not_found', 404);
  const build = deps.db
    .select()
    .from(schema.builds)
    .where(and(eq(schema.builds.id, release.buildId), eq(schema.builds.gameId, sourceGameId)))
    .get();
  const snapshot = deps.db
    .select()
    .from(schema.overrideSnapshots)
    .where(and(eq(schema.overrideSnapshots.id, release.snapshotId), eq(schema.overrideSnapshots.gameId, sourceGameId)))
    .get();
  const foldSha = snapshot?.foldSha;
  if (!build || build.artifact !== 'present' || !snapshot || !foldSha) {
    throw new ForkError('release_incomplete', 409);
  }
  // The commit service writes the copy into the shared repository before it checks it (#3732).
  if (mayHoldGrantedFiles(deps.db, sourceGameId, build.releaseNotesJson)) throw new ForkError('host_file_grants', 422);
  return { release, build, snapshot, foldSha };
}
