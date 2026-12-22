import { ApiError } from './client';

// Remember a refusal only for the current authenticated session and endpoint family. A fresh session can retry.
const refused = new Map<string, Map<string, ApiError>>();
const MAX_SESSIONS = 64;

export async function pollWithAccess<T>(
  sessionId: string | undefined,
  endpoint: string,
  request: () => Promise<T>,
): Promise<T> {
  const previous = sessionId ? refused.get(sessionId)?.get(endpoint) : undefined;
  if (previous) throw previous;
  try {
    return await request();
  } catch (error) {
    if (sessionId && error instanceof ApiError && (error.status === 401 || error.status === 403)) {
      if (!refused.has(sessionId) && refused.size >= MAX_SESSIONS) refused.delete(refused.keys().next().value!);
      const endpoints = refused.get(sessionId) ?? new Map<string, ApiError>();
      endpoints.set(endpoint, error);
      refused.set(sessionId, endpoints);
    }
    throw error;
  }
}

/** Confirming a sign-in in place keeps the session, so what it was refused is worth asking again. */
export function forgetRefusals(): void {
  refused.clear();
}
