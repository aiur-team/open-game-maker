import { rm } from 'node:fs/promises';

import type { AppDeps } from '../app/types.js';
import { withJobLock } from '../builds/job-lock.js';
import { picturesOf } from '../input-checks/run.js';
import { collectBuildArtifact } from '../releases/gc.js';
import {
  buildRow,
  forgetUpload,
  isBranchBuild,
  setBuild,
  uploadExpired,
  uploadLock,
  uploadRecords,
  type UploadRecord,
} from './store.js';

/** Deletes the files of an upload that was never released. A released one is a build like any other. */
async function dropFiles(deps: AppDeps, { buildId }: UploadRecord): Promise<void> {
  if (buildRow(deps, buildId)?.status !== 'building') return;
  setBuild(deps, buildId, { status: 'failed' });
  await collectBuildArtifact(deps, buildId);
}

export async function dropUpload(deps: AppDeps, record: UploadRecord): Promise<void> {
  if (isBranchBuild(deps, record.buildId)) return;
  await dropFiles(deps, record);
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
      else if (record.state === 'refused') await dropFiles(deps, record);
    });
}
