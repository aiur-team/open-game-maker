import { rm } from 'node:fs/promises';

import type { AppDeps } from '../app/types.js';
import { picturesOf } from '../input-checks/run.js';
import { deletePreviews } from '../previews/delete.js';
import { changeRecord, changeRecords, publishState, refuseWork, saveChange } from './change-builds.js';

/** The longest that a preview of a change from outside stays on the studio's disk. */
export const PREVIEW_DAYS = 14;

/**
 * Deletes each preview of a change from outside once the change is published, refused or replaced, and at the latest
 * after PREVIEW_DAYS (#4698). The pictures of a refusal stay for that time as well.
 */
export async function dropOldPreviews(deps: AppDeps, now = Date.now()): Promise<void> {
  for (const { gameId, change, commits } of changeRecords(deps)) {
    const old = (at: string) => now - Date.parse(at) >= PREVIEW_DAYS * 24 * 60 * 60_000;
    const dropped: string[] = [];
    await deletePreviews(deps, gameId, ({ sha, buildId, createdAt }) => {
      const record = changeRecord(deps, gameId, change);
      if (!record || !commits.includes(sha)) return false;
      const { preview } = record;
      /* It is on the disk just before its record names it. */
      if (preview.state === 'building' && preview.commit === sha && !old(createdAt)) return false;
      const wanted = preview.buildId === buildId && (preview.state === 'checking' || preview.state === 'ready');
      if (wanted && !old(createdAt) && publishState(deps, record)?.state !== 'published') return false;
      dropped.push(buildId);
      return true;
    });
    const record = changeRecord(deps, gameId, change);
    const buildId = record?.preview.buildId;
    if (!record || !buildId) continue;
    const { preview } = record;
    if (dropped.includes(buildId) && preview.state !== 'failed') {
      if (publishState(deps, record)?.state === 'published') {
        delete preview.buildId;
        saveChange(deps, record);
      } else {
        const detail = `the preview was deleted after ${PREVIEW_DAYS} days; hand the change in again`;
        refuseWork(deps, record, 'preview', { check: 'preview', detail });
      }
    }
    for (const id of dropped.filter((one) => one !== buildId || preview.state !== 'failed' || !preview.refusal))
      await rm(picturesOf(deps, id), { recursive: true, force: true });
    if (preview.state === 'failed' && old(preview.at))
      await rm(picturesOf(deps, buildId), { recursive: true, force: true });
    if (dropped.length) deps.log({ event: 'change_previews_deleted', gameId, change, count: dropped.length });
  }
}
