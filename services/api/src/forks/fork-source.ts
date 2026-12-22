import type { BoundaryVerdict } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { and, eq } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { mayHoldGrantedFiles } from '../games/file-grants.js';
import type { RightsReason } from '../releases/rights.js';

export class ForkError extends Error {
  constructor(
    readonly code: string,
    readonly status: 403 | 404 | 409 | 422 | 502,
    readonly payload?: { verdict: BoundaryVerdict } | { rights: RightsReason[] },
  ) {
    super(code);
    this.name = 'ForkError';
  }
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
  if (!build || build.artifact !== 'present' || !foldSha) {
    throw new ForkError('release_incomplete', 409);
  }
  // The commit service writes the copy into the shared repository before it checks it (#3732).
  if (mayHoldGrantedFiles(deps.db, sourceGameId, build.releaseNotesJson)) throw new ForkError('host_file_grants', 422);
  return { release, build, foldSha };
}
