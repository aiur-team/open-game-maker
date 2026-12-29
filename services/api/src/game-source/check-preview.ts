import { mkdir, rm } from 'node:fs/promises';

import type { AppDeps } from '../app/types.js';
import { picturesOf, playInBrowsers, type PlayInputs } from '../input-checks/run.js';
import { previewDirectory } from '../previews/store.js';
import { changeRecord, faultsOf, nextPreviewToPlay, NOT_PLAYED, refuseWork, saveChange } from './change-builds.js';

const AGAIN_MS = 15 * 60_000;
const TRIES = 4;

/**
 * Plays the preview of a change with the check that every release has to pass (#4698). Its result is about the preview
 * alone: nothing is signed, and the version for the players is built and played again from main.
 */
export async function checkNextPreview(
  deps: AppDeps,
  play: PlayInputs = playInBrowsers,
  now = Date.now(),
): Promise<string | undefined> {
  const next = nextPreviewToPlay(deps, now, AGAIN_MS);
  const buildId = next?.preview.buildId;
  if (!next || !buildId) return undefined;
  const { gameId, change } = next;
  const { inputVerdict } = await import('@ogm/gm-verify');
  const out = picturesOf(deps, buildId);
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  const results = await play(deps, previewDirectory(deps, gameId, buildId), out, true).catch((error: unknown) => {
    deps.log({ event: 'change_preview_not_played', gameId, change, reason: (error as Error).message.slice(0, 300) });
    return [];
  });
  const verdict = inputVerdict(results);
  const record = changeRecord(deps, gameId, change);
  /* Another version of the change was handed in while this one was played. */
  if (record?.preview.buildId !== buildId || record.preview.state !== 'checking') return buildId;
  const tries = record.preview.tries + 1;
  if (verdict === 'fail') refuseWork(deps, record, 'preview', { check: 'input check', detail: faultsOf(results) });
  else if (verdict === 'pass') Object.assign(record.preview, { state: 'ready' });
  else if (tries >= TRIES) refuseWork(deps, record, 'preview', { check: 'input check', detail: NOT_PLAYED });
  else Object.assign(record.preview, { tries, at: new Date(now).toISOString() });
  saveChange(deps, record);
  if (verdict === 'pass') await rm(out, { recursive: true, force: true });
  deps.log({ event: 'change_preview_played', gameId, change, verdict });
  return buildId;
}
