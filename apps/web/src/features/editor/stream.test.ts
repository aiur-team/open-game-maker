import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Transaction } from '@ogm/contracts/browser';

import { connectTransactionStream } from './stream';

class FakeEventSource {
  readyState = 1;
  readonly listeners = new Map<string, Set<(event: MessageEvent<string>) => void>>();
  readonly close = vi.fn();

  addEventListener(name: string, listener: (event: MessageEvent<string>) => void): void {
    const listeners = this.listeners.get(name) ?? new Set();
    listeners.add(listener);
    this.listeners.set(name, listeners);
  }

  removeEventListener(name: string, listener: (event: MessageEvent<string>) => void): void {
    this.listeners.get(name)?.delete(listener);
  }

  emit(name: string, transaction: Transaction): void {
    const event = new MessageEvent(name, { data: JSON.stringify(transaction) });
    for (const listener of this.listeners.get(name) ?? []) listener(event);
  }
}

describe('transaction stream', () => {
  afterEach(() => vi.useRealTimers());

  it('opens again after the server refused it, from the last change it brought', async () => {
    vi.useFakeTimers();
    const sources: FakeEventSource[] = [];
    const open = vi.fn<(game: string, branch: string, after: number) => FakeEventSource>(() => {
      const source = new FakeEventSource();
      sources.push(source);
      return source;
    });
    const receive = vi.fn();
    const stream = connectTransactionStream({ gameId: 'game', branch: 'main', after: 4, receive, open });
    const fail = (readyState: number) => {
      const source = sources.at(-1)!;
      source.readyState = readyState;
      source.emit('error', {} as Transaction);
    };
    sources[0]!.emit('tx', { rev: 5 } as Transaction);

    // The browser is trying again itself.
    fail(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(open).toHaveBeenCalledTimes(1);

    fail(2);
    await vi.advanceTimersByTimeAsync(5_000);
    fail(2);
    await vi.advanceTimersByTimeAsync(9_000);
    expect(open).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(open.mock.calls.map(([, , after]) => after)).toEqual([4, 5, 5]);
    sources[0]!.emit('tx', { rev: 6 } as Transaction);
    sources[2]!.emit('tx', { rev: 6 } as Transaction);
    expect(receive).toHaveBeenCalledTimes(2);

    fail(2);
    stream.close();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(open).toHaveBeenCalledTimes(3);
    for (const source of sources) expect(source.close).toHaveBeenCalled();
  });

  it('forwards parsed transactions and closes idempotently', () => {
    const source = new FakeEventSource();
    const receive = vi.fn();
    const transaction = { rev: 5 } as Transaction;
    const stream = connectTransactionStream({
      gameId: 'game',
      branch: 'main',
      after: 4,
      receive,
      open: () => source,
    });

    source.emit('tx', transaction);
    stream.close();
    stream.close();
    source.emit('tx', { rev: 6 } as Transaction);

    expect(receive).toHaveBeenCalledOnce();
    expect(receive).toHaveBeenCalledWith(transaction);
    expect(source.close).toHaveBeenCalledOnce();
  });
});
