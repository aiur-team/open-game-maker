import { buildDir } from '@ogm/games-host/layout';

import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { withArtifactMutation } from '../builds/artifact-lock.js';
import { carryManifestTitle } from '../builds/build-listing.js';
import { readJson } from '../builds/build-validation.js';
import { withJobLock } from '../builds/job-lock.js';
import { switchToBuild } from '../builds/publish.js';
import { queueDisplayImages } from '../builds/store-files.js';
import { uploadOrServeLocally } from '../builds/publish-failure.js';
import { getDesignRuntime } from '../design/routes.js';
import { resolveBranch } from '../design/store.js';
import { readCommitPlace } from '../game-source/commit-reads.js';
import { findGame } from '../games/games.js';
import { requireInputCheck } from '../input-checks/gate.js';
import { ReleaseError } from '../releases/errors.js';
import { requireReleasePolicy } from '../releases/release-policy.js';
import { updateBuild, type ReleaseRuntime } from '../releases/service.js';
import { buildRow, uploadLock, uploadRecord } from './store.js';

type Shown = { rev?: number | undefined; liveReleaseId?: string | null | undefined };

/** Refuses when the version or the design changed since the person who releases looked, before anything is changed. */
function requireStillShown(deps: AppDeps, gameId: string, { rev, liveReleaseId }: Shown): void {
  if (liveReleaseId !== undefined && findGame(deps.db, gameId).publishedReleaseId !== liveReleaseId)
    throw new ReleaseError('pointer_moved', 409);
  if (rev !== undefined && resolveBranch(deps.sqlite, gameId, 'main').headRev !== rev)
    throw new ReleaseError('design_superseded', 409);
}

/**
 * The step before the release of an upload (#4698): makes it main's build, as a build of our own is before its release.
 * Until then no release takes it. It has to have passed its checks, and its commit has to be on main and no older than
 * the build it replaces, so that nobody's work is lost. Does nothing for any other build, or when run again. Answers the
 * design revision to release, which lets the release wait for its release check as the app's own button does.
 */
export async function openUpload(
  deps: AppDeps,
  runtime: ReleaseRuntime,
  gameId: string,
  buildId: string,
  shown: Shown,
): Promise<number | undefined> {
  if (!uploadRecord(deps, buildId)) return undefined;
  requireStillShown(deps, gameId, shown);
  let opened: number | undefined;
  await withJobLock(uploadLock(gameId), async () => {
    const record = uploadRecord(deps, buildId);
    const build = buildRow(deps, buildId);
    if (!record || !build || record.gameId !== gameId) throw new HttpError(404, 'build_not_found');
    if (build.status === 'tested') return;
    if (record.state !== 'ready')
      throw new HttpError(409, record.state === 'refused' ? 'upload_refused' : 'upload_not_checked');
    requireInputCheck(deps, build);
    const main = resolveBranch(deps.sqlite, gameId, 'main');
    const live = main.latestBuildId ? buildRow(deps, main.latestBuildId) : undefined;
    const place = await readCommitPlace(deps, gameId, record.commit, live?.gitSha);
    if (!place.onMain)
      throw new HttpError(409, 'commit_not_on_main', 'merge the change, build main and upload that build');
    if (!place.after)
      throw new HttpError(409, 'commit_older', 'the game has a newer build; build the newest main and upload that');
    /* Asked again by the release itself; here so that a build it would refuse never becomes main's. */
    await requireReleasePolicy(deps, runtime, build, findGame(deps.db, gameId));
    const design = getDesignRuntime(deps);
    const directory = buildDir(deps.config.gamesRoot, gameId, buildId);
    await withArtifactMutation(async () => {
      await uploadOrServeLocally(deps, directory, gameId, buildId);
      await queueDisplayImages(deps, gameId, buildId);
      /* A build of our own may have arrived since its commit was asked about. */
      if (resolveBranch(deps.sqlite, gameId, 'main').latestBuildId !== main.latestBuildId)
        throw new HttpError(409, 'build_superseded', 'the game got another build just now; try again');
      requireStillShown(deps, gameId, shown);
      if (main.latestBuildId === buildId) return;
      const { transaction } = await switchToBuild(deps, design, gameId, main.id, buildId);
      design.stream.publish(main.id, transaction);
      opened = transaction.rev;
    });
    await updateBuild(deps, runtime, buildId, 'tested');
    const manifest = (await readJson(`${directory}/manifest.json`)) as { title: string };
    carryManifestTitle(deps, gameId, manifest.title);
    deps.log({ event: 'upload_opened', gameId, buildId });
  });
  if (opened !== undefined) return opened;
  const main = resolveBranch(deps.sqlite, gameId, 'main');
  return main.latestBuildId === buildId ? main.headRev : undefined;
}
