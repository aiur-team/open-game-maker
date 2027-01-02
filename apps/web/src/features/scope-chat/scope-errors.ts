import { ApiError } from '../../lib/api/client';
import { limitRefusalText, type LimitRefusal } from '../energy/api';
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
  }
  // A limit (402) is its own state: trying again before the reset cannot change it.
  if (cause instanceof ApiError && cause.status === 402)
    return {
      status: 'limited',
      error: limitRefusalText((cause.body ?? {}) as LimitRefusal) ?? 'Your allowance is used up for now.',
    };
  if (isTransient(cause) || (cause instanceof ApiError && [404, 503].includes(cause.status)))
    return { status: 'unavailable', error: 'The builder is unavailable right now. Try again later.' };
  return { status: 'error', error: 'The builder lost the conversation. Try again.' };
}
