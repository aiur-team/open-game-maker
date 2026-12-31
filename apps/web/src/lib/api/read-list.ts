import { api, type ApiInit } from './client';
import { REVIEW_LIST_MS, withDeadline } from './deadline';

/**
 * For reading a list or a state: a request that never gets an answer fails after a while, so the list says so and is
 * asked for again (#3839). Never for a request that changes something, which may have arrived when it is cut off.
 */
export function readList<T>(path: string, init: Omit<ApiInit, 'method' | 'json' | 'body'> = {}): Promise<T> {
  return withDeadline(init.signal ?? undefined, (signal) => api<T>(path, { ...init, signal }), REVIEW_LIST_MS);
}
