import type { Transaction } from '@ogm/contracts/browser';

import { whileAwake } from '../../lib/awake';
import { openTransactionStream, parseTransactionEvent } from './api';

type TransactionEventListener = (event: MessageEvent<string>) => void;

export type TransactionEventSource = {
  addEventListener(name: string, listener: TransactionEventListener): void;
  removeEventListener(name: string, listener: TransactionEventListener): void;
  close(): void;
};

export type TransactionStreamOptions = {
  gameId: string;
  branch: string;
  after: number;
  receive(transaction: Transaction): void;
  onError?(): void;
  open?(gameId: string, branch: string, after: number): TransactionEventSource;
};

export function connectTransactionStream(options: TransactionStreamOptions): { close(): void } {
  let after = options.after;
  /* An idle tab disconnects; the server replays from the last revision seen when it wakes. */
  const stop = whileAwake(() => {
    const source = (options.open ?? defaultOpen)(options.gameId, options.branch, after);
    const receive: TransactionEventListener = (event) => {
      const transaction = parseTransactionEvent(event);
      after = Math.max(after, transaction.rev);
      options.receive(transaction);
    };
    const error: TransactionEventListener = () => options.onError?.();
    source.addEventListener('tx', receive);
    source.addEventListener('error', error);
    return () => {
      source.removeEventListener('tx', receive);
      source.removeEventListener('error', error);
      source.close();
    };
  });
  return { close: stop };
}

function defaultOpen(gameId: string, branch: string, after: number): TransactionEventSource {
  return openTransactionStream(gameId, branch, after) as unknown as TransactionEventSource;
}
