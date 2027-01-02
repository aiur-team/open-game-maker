import type { Client } from '@colyseus/core';

/**
 * What the players ask of a page that says nothing (#4008). They ask again every second, and a phone that wakes would
 * answer all of it at once, which looks like abuse. The connection keeps the first request for it, so that one is enough.
 */
export class OpenRequests {
  private readonly open = new WeakMap<Client, Set<string>>();

  /** It lives, so it may be asked again. */
  heard(page: Client): void {
    this.open.delete(page);
  }

  /** True when the same request from the same page waits for this one already. */
  isRepeated(page: Client, from: Client, message: object): boolean {
    const request = `${from.sessionId} ${JSON.stringify(message)}`;
    const waiting = this.open.get(page) ?? new Set();
    this.open.set(page, waiting);
    return waiting.size === waiting.add(request).size;
  }
}
