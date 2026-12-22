import { ApiError } from '../../lib/api/client';
import type { ScopeStatus } from './useScopeSession';

/** A failure that a later attempt can fix: the API's own retryable refusal, a proxy timeout, or a dropped request. */
export function isTransient(cause: unknown): boolean {
  if (!(cause instanceof ApiError)) return cause instanceof TypeError;
  return cause.status === 429 || cause.status === 502 || cause.status === 504 || isDraftScopeUnavailable(cause);
}

function isDraftScopeUnavailable(cause: ApiError): boolean {
  return (
    cause.status === 503 &&
    Boolean(cause.body) &&
    typeof cause.body === 'object' &&
    (cause.body as { error?: unknown }).error === 'draft_scope_unavailable'
  );
}

export function isDraftFinished(cause: unknown): boolean {
  return (
    cause instanceof ApiError &&
    cause.status === 409 &&
    (cause.body as { error?: unknown } | null)?.error === 'draft_already_finished'
  );
}

export function describeScopeFailure(cause: unknown): { status: ScopeStatus; error: string } {
  if (cause instanceof ApiError && cause.body && typeof cause.body === 'object') {
    if (cause.status === 401 && 'error' in cause.body && cause.body.error === 'fresh_sign_in_required')
      return { status: 'reauthenticate', error: '' };
    if (
      cause.status === 402 &&
      'window' in cause.body &&
      cause.body.window === 'week' &&
      'resetsAt' in cause.body &&
      typeof cause.body.resetsAt === 'string'
    ) {
      const reset = new Date(cause.body.resetsAt).toLocaleString(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short',
      });
      return { status: 'unavailable', error: `The interim new-game limit is exhausted. The limit resets ${reset}.` };
    }
  }
  if (isTransient(cause) || (cause instanceof ApiError && [402, 404, 503].includes(cause.status)))
    return { status: 'unavailable', error: 'The builder is unavailable right now. Try again later.' };
  return { status: 'error', error: 'The builder lost the conversation. Try again.' };
}
