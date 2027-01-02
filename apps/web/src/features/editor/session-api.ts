import type { DesignDoc, EditorCommand, Transaction } from '@ogm/contracts/browser';

import type { DesignSnapshot, InstanceResetRequest, LeaseResult, TransactionBody, TransactionPostResult } from './api';

/** What an editing session asks of the server. */
export type SessionApi = {
  postTransaction(body: TransactionBody, signal?: AbortSignal): Promise<TransactionPostResult>;
  getSnapshot(signal?: AbortSignal): Promise<DesignSnapshot>;
  /** The changes saved after a revision. */
  getTransactions?(after: number, signal: AbortSignal): Promise<Transaction[]>;
  /** A gap may have let the lease lapse. It comes back unless somebody else has taken over. */
  renewLease?(): Promise<LeaseResult | undefined>;
  resetInstances?(
    input: InstanceResetRequest,
  ): Promise<{ transaction: Transaction; doc: DesignDoc; inverseCommands: EditorCommand[] }>;
};
