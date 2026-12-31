import { createHash } from 'node:crypto';
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

import { buildDir, markComplete } from '@ogm/games-host/layout';

import type { AppDeps } from '../app/types.js';
import { withArtifactMutation } from '../builds/artifact-lock.js';
import { prepareBuildArchive } from '../builds/build-validation.js';
import { withJobLock } from '../builds/job-lock.js';
import { stagingRoot } from '../builds/publish.js';
import { storeBuildFiles } from '../builds/store-files.js';
import { buildFacts } from '../builds/resume-publish.js';
import { untarGz } from '../builds/untar.js';
import { resolveBranch } from '../design/store.js';
import type { GameRow } from '../games/games.js';
import { releaseRuntimeFor } from '../releases/routes.js';
import { registerBuild } from '../releases/service.js';
import { dropUpload } from './drop.js';
import { checkUploadedFiles } from './files.js';
import {
  buildRow,
  forgetUpload,
  saveUpload,
  setBuild,
  stagingName,
  uploadExpired,
  uploadLock,
  uploadRecords,
  type UploadRecord,
} from './store.js';

type Upload = { commit: string; by: string; archive: Buffer };

/**
 * Checks the files of a finished build and keeps them as a build that nobody but the game's editors can open. Nothing in
 * them is run here. Until all of them are stored it stays `storing`, which nothing opens or releases; sent again, the same
 * upload answers the same build.
 */
export async function receiveUpload(deps: AppDeps, game: GameRow, upload: Upload): Promise<UploadRecord> {
  const { commit, by, archive } = upload;
  const sha256 = createHash('sha256').update(archive).digest('hex');
  return withJobLock(uploadLock(game.id), async () => {
    const waiting = uploadRecords(deps).filter(
      (one) => one.gameId === game.id && one.by === by && buildRow(deps, one.buildId)?.status === 'building',
    );
    const same = waiting.find(
      (one) =>
        one.sha256 === sha256 &&
        one.commit === commit &&
        ['checking', 'ready'].includes(one.state) &&
        !uploadExpired(one),
    );
    if (same) return same;
    const temporary = join(stagingRoot(deps), stagingName());
    try {
      await mkdir(temporary, { recursive: true });
      await untarGz(archive, temporary);
      await checkUploadedFiles(temporary);
      const manifest = await prepareBuildArchive(deps, game.id, temporary);
      const at = new Date().toISOString();
      const record = { gameId: game.id, commit, sha256, by, at, state: 'storing' as const, tries: 0 };
      const kept = await keep(deps, game, record, temporary, manifest);
      saveUpload(deps, kept);
      /* One upload of each person waits at a time. */
      for (const old of waiting) await dropUpload(deps, old);
      return kept;
    } finally {
      await rm(temporary, { recursive: true, force: true });
    }
  });
}

async function keep(
  deps: AppDeps,
  game: GameRow,
  record: Omit<UploadRecord, 'buildId'>,
  files: string,
  manifest: Awaited<ReturnType<typeof prepareBuildArchive>>,
): Promise<UploadRecord> {
  const branch = resolveBranch(deps.sqlite, game.id, 'main');
  /* Written here and never read from the archive, where it could claim rights that only the host gives. */
  const releaseNotes = { baseReleaseId: game.publishedReleaseId, baseSha: null, entries: [] };
  return withArtifactMutation(async () => {
    const { id } = registerBuild(deps, releaseRuntimeFor(deps), game.id, {
      ...{ branchId: branch.id, gitSha: record.commit, artifactPath: deps.config.gamesRoot, releaseNotes },
      ...(await buildFacts(manifest, files)),
    });
    saveUpload(deps, { ...record, buildId: id });
    const target = buildDir(deps.config.gamesRoot, game.id, id);
    try {
      setBuild(deps, id, { artifactPath: target });
      const previousBuildId = branch.latestBuildId;
      await storeBuildFiles(deps, { gameId: game.id, buildId: id, previousBuildId, files, manifest });
      await markComplete(target);
    } catch (error) {
      setBuild(deps, id, { status: 'failed', artifact: 'gc' });
      forgetUpload(deps, id);
      await rm(target, { recursive: true, force: true });
      throw error;
    }
    return { ...record, buildId: id, state: 'checking' };
  });
}
