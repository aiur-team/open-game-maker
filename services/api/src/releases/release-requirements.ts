import type { AppDeps } from '../app/types.js';
import { requireInputCheck } from '../input-checks/gate.js';
import { ReleaseError } from './errors.js';
import { requireOffersBuilt } from './merged-offers.js';
import { requireReleaseCheck } from './release-check-store.js';

/** Every new version passes here, whoever made it and however. */
export function requireChecks(
  deps: AppDeps,
  {
    gameId,
    buildId,
    mode,
    designRev,
  }: { gameId: string; buildId: string; mode?: 'automatic' | 'backfill'; designRev?: number },
): void {
  requireReleaseCheck(deps, buildId, mode === 'backfill' ? undefined : designRev);
  requireInputCheck(deps, { id: buildId, gameId });
}

/** The files of merged offers have to be in the build before it is played with every input. */
export async function requirePlayable(
  deps: AppDeps,
  build: { id: string; gameId: string; gitSha: string },
  mode?: 'automatic' | 'backfill',
): Promise<void> {
  if (mode !== 'backfill') await requireOffersBuilt(deps, build);
  requireInputCheck(deps, build);
}

export function requireReleaseJob(deps: AppDeps, gameId: string, jobId: string, allowDone: boolean): void {
  const job = deps.sqlite
    .prepare<[string, string], { state: string }>('SELECT state FROM jobs WHERE id = ? AND game_id = ?')
    .get(jobId, gameId);
  if (!job || job.state === 'failed' || job.state === 'cancelled' || (!allowDone && job.state === 'done'))
    throw new ReleaseError('job_not_active', 409);
}
