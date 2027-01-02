import type { AppDeps } from '../app/types.js';
import { findGame } from '../games/games.js';
import { proofOf } from '../input-checks/gate.js';
import { isStopping, oneWay, runInputCheck, type PlayInputs } from '../input-checks/run.js';
import { ReleaseError } from '../releases/errors.js';
import { gateErrors } from '../releases/gate-errors.js';
import { requireReleasePolicy } from '../releases/release-policy.js';
import { releaseRuntimeFor } from '../releases/routes.js';
import { buildRow, saveUpload, uploadRecord, uploadRecords, type UploadRecord } from './store.js';

const AGAIN_MS = 15 * 60_000;
const TRIES = 4;
const NOT_CHECKED = 'the studio could not check this build; ask whoever runs it';

/**
 * Checks the upload that has waited longest: first the licences and integrations that a release asks for, then the input
 * check, whose signed result is about exactly these files and is the one that the release looks for.
 */
export async function checkNextUpload(
  deps: AppDeps,
  play?: PlayInputs,
  now = Date.now(),
  giveWay?: () => boolean,
): Promise<string | undefined> {
  const next = uploadRecords(deps)
    .filter(({ state, buildId }) => state === 'checking' && buildRow(deps, buildId)?.status === 'building')
    .filter(({ triedAt }) => !triedAt || now - Date.parse(triedAt) >= AGAIN_MS)
    .sort((a, b) => a.at.localeCompare(b.at))[0];
  if (!next) return undefined;
  const { gameId, buildId } = next;
  let found: Pick<UploadRecord, 'state' | 'refusal'>;
  const way = oneWay(next.gaveWay, giveWay);
  let gaveWay = false;
  try {
    found = await check(deps, next, play, way.giveWay);
  } catch (error) {
    /* The API cut it off itself: no try. */
    if (isStopping(deps)) return buildId;
    deps.log({ event: 'upload_not_checked', gameId, buildId, reason: (error as Error).message.slice(0, 300) });
    gaveWay = way.gave();
    const gaveUp = !gaveWay && next.tries + 1 >= TRIES;
    found = gaveUp
      ? { state: 'refused', refusal: { check: 'input check', detail: NOT_CHECKED } }
      : { state: 'checking' };
  }
  /* A newer upload may have taken its place while it was played. */
  const record = uploadRecord(deps, buildId);
  if (!record) return buildId;
  const tries = record.tries + (gaveWay ? 0 : 1);
  saveUpload(deps, { ...record, ...found, tries, gaveWay, triedAt: new Date(now).toISOString() });
  deps.log({ event: 'upload_checked', gameId, buildId, state: found.state, check: found.refusal?.check });
  return buildId;
}

async function check(
  deps: AppDeps,
  { gameId, buildId }: UploadRecord,
  play?: PlayInputs,
  giveWay?: () => boolean,
): Promise<Pick<UploadRecord, 'state' | 'refusal'>> {
  try {
    await requireReleasePolicy(deps, releaseRuntimeFor(deps), buildRow(deps, buildId)!, findGame(deps.db, gameId));
  } catch (error) {
    if (!(error instanceof ReleaseError)) throw error;
    const name = error.code === 'rights' ? 'licences' : error.code.replaceAll('_', ' ');
    return { state: 'refused', refusal: { check: name, detail: gateErrors(error).join('\n').slice(0, 2_000) } };
  }
  const outcome = await runInputCheck(deps, { gameId, buildId }, play, giveWay);
  if (outcome === 'inconclusive') throw new Error('input_check_inconclusive');
  if (outcome === 'passed') return { state: 'ready' };
  const detail = (proofOf(deps, 'check', buildId)?.results ?? [])
    .filter(({ verdict }) => verdict !== 'pass')
    .map(({ id, reason }) => `${id}: ${reason}`)
    .join('\n');
  return { state: 'refused', refusal: { check: 'input check', detail: detail.slice(0, 2_000) } };
}
