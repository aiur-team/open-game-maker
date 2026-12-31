import { rm } from 'node:fs/promises';

import type { AppDeps } from '../app/types.js';
import { withJobLock } from '../builds/job-lock.js';
import { picturesOf } from '../input-checks/run.js';
import { ReleaseError } from '../releases/errors.js';
import { collectBuildArtifact } from '../releases/gc.js';
import {
  buildRow,
  forgetUpload,
  isBranchBuild,
  saveUpload,
  setBuild,
  uploadExpired,
  uploadLock,
  uploadRecords,
  type UploadRecord,
} from './store.js';

/**
 * Deletes the files of an upload that was never released, and answers whether they are gone. Something can still need
 * them, such as a bug report made in the preview; then a later sweep tries again.
 */
async function dropFiles(deps: AppDeps, { buildId }: UploadRecord): Promise<boolean> {
  const build = buildRow(deps, buildId);
  /* A released one is a build like any other. */
  if (!build || build.artifact !== 'present' || build.status === 'tested') return true;
  if (build.status === 'building') setBuild(deps, buildId, { status: 'failed' });
  try {
    await collectBuildArtifact(deps, buildId);
    return true;
  } catch (error) {
    if (error instanceof ReleaseError && error.code === 'build_referenced') return false;
    throw error;
  }
}

const GONE = { check: 'waiting time', detail: 'a newer upload took its place, or nobody released it in time' };

export async function dropUpload(deps: AppDeps, record: UploadRecord): Promise<void> {
  if (isBranchBuild(deps, record.buildId)) return;
  if (!(await dropFiles(deps, record))) {
    /* Kept, so that the files are found again; nobody can open or release it any more. */
    saveUpload(deps, { ...record, state: 'refused', refusal: record.refusal ?? GONE });
    return;
  }
  await rm(picturesOf(deps, record.buildId), { recursive: true, force: true });
  forgetUpload(deps, record.buildId);
  deps.log({ event: 'upload_deleted', gameId: record.gameId, buildId: record.buildId });
}

/** Deletes a refused upload's files at once, and everything about an unreleased one after its days (#4698). */
export async function dropOldUploads(deps: AppDeps, now = Date.now()): Promise<void> {
  for (const { gameId, buildId } of uploadRecords(deps))
    await withJobLock(uploadLock(gameId), async () => {
      const record = uploadRecords(deps).find((one) => one.buildId === buildId);
      if (!record) return;
      const released = buildRow(deps, buildId)?.status === 'tested';
      /* Storing goes on under this lock, so here it means that the API stopped in the middle. */
      const broken = record.state === 'storing' || uploadExpired(record, now);
      if (broken && !released) await dropUpload(deps, record);
      else if (record.state === 'refused' && !released) await dropFiles(deps, record);
    });
}
