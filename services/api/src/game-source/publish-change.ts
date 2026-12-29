import { CHANGE_REFUSED, MAIN_MOVED, type SourceChangeState } from '@ogm/contracts';

import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { CommitUnavailable, HttpCommitClient } from '../releases/commit-client.js';
import { markOutsideCode } from './outside-code.js';
import { changeRecord, saveChange, type ChangeRecord } from './change-builds.js';

/** Everything that has to be true of the exact commit before it may go to main. */
function requirePublishable(record: ChangeRecord | undefined, state: SourceChangeState, commit: string): ChangeRecord {
  if (state.state === 'closed') throw new HttpError(409, 'change_closed');
  if (state.commit !== commit) throw new HttpError(409, 'change_replaced', 'a newer version of this change came in');
  if (state.moved) throw new HttpError(409, MAIN_MOVED, undefined, state.moved);
  const open = state.checks.filter((check) => check.state !== 'passed');
  if (state.state === 'open' && open.length)
    throw new HttpError(409, 'change_checks', open.map((check) => `${check.name}: ${check.state}`).join('; '), {
      checks: open,
    });
  if (!record || record.preview.commit !== commit || record.preview.state !== 'ready')
    throw new HttpError(409, 'preview_not_ready', 'the preview of this change has not passed its checks');
  return record;
}

/**
 * Merges a change whose preview passed, and asks the host for the build that players get. That build then goes the way
 * of every other one: the same release gate, release check and input check, on what is on main by then.
 */
export async function publishChange(
  deps: AppDeps,
  gameId: string,
  state: SourceChangeState,
  commit: string,
): Promise<ChangeRecord> {
  const known = changeRecord(deps, gameId, state.change);
  if (known) markOutsideCode(deps, gameId);
  /* Asked again: a build that failed is made once more, anything else goes on as it was. */
  if (known?.publish) {
    if (known.publish.state !== 'failed') return known;
    Object.assign(known.publish, { state: 'waiting', at: new Date().toISOString(), tries: 0, refusal: undefined });
    saveChange(deps, known);
    return known;
  }
  const record = requirePublishable(known, state, commit);
  let sha = state.merged;
  if (state.state === 'open') {
    const client = new HttpCommitClient(deps.config.commitInternalUrl, deps.config.commitServiceToken);
    const result = await client
      .execute({ kind: 'merge', gameId, prNumber: state.change, sha: commit })
      .catch((error: unknown) => {
        if (error instanceof CommitUnavailable) throw new HttpError(503, 'change_unavailable');
        throw error;
      });
    if (!result.ok) throw new HttpError(422, CHANGE_REFUSED, undefined, { reasons: result.verdict.reasons });
    sha = result.sha;
  }
  if (!sha) throw new HttpError(503, 'change_unavailable');
  record.publish = { commit: sha, at: new Date().toISOString(), tries: 0, state: 'waiting' };
  saveChange(deps, record);
  return record;
}
