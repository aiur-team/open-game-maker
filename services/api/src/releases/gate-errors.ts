import { ReleaseError } from './errors.js';

// One line per refused item: `auto_publish_failed` alone hid restorebound's missing files for days (#1786).
export function gateErrors(error: unknown): string[] {
  if (!(error instanceof ReleaseError))
    return [error instanceof Error ? `${error.name}: ${error.message}` : 'unknown_error'];
  const payload = error.payload;
  const reasons = !payload || 'inputs' in payload ? [] : 'rights' in payload ? payload.rights : payload.verdict.reasons;
  return reasons.length ? reasons.map((r) => (r.path ? `${r.path}: ${r.detail}` : r.detail)) : [error.code];
}

/** What a refused automatic release leaves behind: one that waits for its input check or is held, none at all, or a failed one. */
export function refusedResult(error: unknown): 'pending' | 'skipped' | 'failed' {
  if (!(error instanceof ReleaseError)) return 'failed';
  if (['input_check_required', 'build_held'].includes(error.code)) return 'pending';
  return ['game_unpublished', 'job_not_active'].includes(error.code) ? 'skipped' : 'failed';
}
