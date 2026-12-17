import { ApiError } from '../../lib/api/client';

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
