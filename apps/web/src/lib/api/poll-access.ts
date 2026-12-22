import { ApiError } from './client';

// Remember a refusal only for the current authenticated session and endpoint family. A fresh session can retry.
let refused = new Map<string, Map<string, ApiError>>();
const MAX_SESSIONS = 64;

export async function pollWithAccess<T>(
  sessionId: string | undefined,
  endpoint: string,
  request: () => Promise<T>,
): Promise<T> {
  const remembered = refused;
  const previous = sessionId ? remembered.get(sessionId)?.get(endpoint) : undefined;
  if (previous) throw previous;
  try {
    return await request();
  } catch (error) {
    if (sessionId && error instanceof ApiError && (error.status === 401 || error.status === 403)) {
      if (!remembered.has(sessionId) && remembered.size >= MAX_SESSIONS)
        remembered.delete(remembered.keys().next().value!);
      const endpoints = remembered.get(sessionId) ?? new Map<string, ApiError>();
      endpoints.set(endpoint, error);
      remembered.set(sessionId, endpoints);
    }
    throw error;
  }
}

/**
 * Confirming a sign-in in place keeps the session, so what it was refused is worth asking again. A new map, so a read
 * still in flight cannot bring its old refusal back.
 */
export function forgetRefusals(): void {
  refused = new Map();
}
