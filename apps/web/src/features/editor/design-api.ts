import { api } from '../../lib/api/client';
import { withDeadline } from '../../lib/api/deadline';
import { getDesignSnapshot, postTransaction, resetInstanceCount, type TransactionBody } from './api';
import type { LeaseController } from './lease';
import type { EditorSessionOptions } from './session';

/**
 * A change without an answer in this time is sent again. The server saves it once at most: every try names the same
 * revision to go on, and only one change can follow a revision.
 */
const POST_MS = 15_000;
/** Each time it may take twice as long: at 100 kbit/s the largest change needs a minute. */
const LONGEST_POST_MS = 60_000;

/** The saved design of a branch, as one session changes it. */
export function designApi(gameId: string, branch: string, lease: LeaseController): EditorSessionOptions['api'] {
  const log = `/games/${encodeURIComponent(gameId)}/branches/${encodeURIComponent(branch)}/transactions?format=json`;
  let patience = POST_MS;
  const save = async (body: TransactionBody) => {
    try {
      const result = await withDeadline(undefined, (signal) => postTransaction(gameId, branch, body, signal), patience);
      if (result.ok) patience = POST_MS;
      return result;
    } catch (error) {
      patience = Math.min(patience * 2, LONGEST_POST_MS);
      throw error;
    }
  };
  return {
    postTransaction: (body, signal) => (signal ? postTransaction(gameId, branch, body, signal) : save(body)),
    getSnapshot: (signal) => getDesignSnapshot(gameId, branch, signal),
    getTransactions: (after, signal) => api(`${log}&after=${after}`, { signal }),
    renewLease: () => lease.renew(),
    resetInstances: (body) =>
      withDeadline(undefined, (signal) => resetInstanceCount(gameId, branch, body, signal), POST_MS),
  };
}
