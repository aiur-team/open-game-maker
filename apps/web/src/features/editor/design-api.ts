import { api } from '../../lib/api/client';
import { withDeadline } from '../../lib/api/deadline';
import { getDesignSnapshot, postTransaction, resetInstanceCount } from './api';
import type { LeaseController } from './lease';
import type { EditorSessionOptions } from './session';

const POST_MS = 15_000;

/** The saved design of a branch, as one session changes it. */
export function designApi(gameId: string, branch: string, lease: LeaseController): EditorSessionOptions['api'] {
  const log = `/games/${encodeURIComponent(gameId)}/branches/${encodeURIComponent(branch)}/transactions?format=json`;
  return {
    postTransaction: (body, signal) =>
      signal
        ? postTransaction(gameId, branch, body, signal)
        : // Without an answer in this time the edit is sent again. The server saves it once at most.
          withDeadline(undefined, (late) => postTransaction(gameId, branch, body, late), POST_MS),
    getSnapshot: (signal) => getDesignSnapshot(gameId, branch, signal),
    getTransactions: (after, signal) => api(`${log}&after=${after}`, { signal }),
    renewLease: () => lease.renew(),
    resetInstances: (body) =>
      withDeadline(undefined, (signal) => resetInstanceCount(gameId, branch, body, signal), POST_MS),
  };
}
