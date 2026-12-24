import type { Transaction } from '@ogm/contracts/browser';

import { whileAwake } from '../../lib/awake';
import { openTransactionStream, parseTransactionEvent } from './api';

type TransactionEventListener = (event: MessageEvent<string>) => void;

/** EventSource.CLOSED */
const CLOSED = 2;
const REOPEN_MS = 5_000;
const LONGEST_REOPEN_MS = 60_000;

export type TransactionEventSource = {
  readonly readyState?: number;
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
  let misses = 0;
  const connect = (): (() => void) => {
    const source = (options.open ?? defaultOpen)(options.gameId, options.branch, after);
    let retry: ReturnType<typeof setTimeout> | undefined;
    const receive: TransactionEventListener = (event) => {
      const transaction = parseTransactionEvent(event);
      after = Math.max(after, transaction.rev);
      options.receive(transaction);
    };
    const opened = () => void (misses = 0);
    /* The browser itself tries again after a lost connection, but not after an answer such as 502. */
    const error: TransactionEventListener = () => {
      options.onError?.();
      if (source.readyState !== CLOSED || retry) return;
      const pause = Math.min(REOPEN_MS * 2 ** misses++, LONGEST_REOPEN_MS);
      retry = setTimeout(() => {
        disconnect();
        disconnect = connect();
      }, pause);
    };
    let disconnect = () => {
      clearTimeout(retry);
      source.removeEventListener('tx', receive);
      source.removeEventListener('open', opened);
      source.removeEventListener('error', error);
      source.close();
    };
    source.addEventListener('tx', receive);
    source.addEventListener('open', opened);
    source.addEventListener('error', error);
    return () => disconnect();
  };
  /* An idle tab disconnects; the server replays from the last revision seen when it wakes. */
  return { close: whileAwake(connect) };
}

function defaultOpen(gameId: string, branch: string, after: number): TransactionEventSource {
  return openTransactionStream(gameId, branch, after) as unknown as TransactionEventSource;
}
