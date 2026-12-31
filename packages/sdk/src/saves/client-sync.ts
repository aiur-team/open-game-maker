import { savesPath } from '@ogm/contracts/browser';

import type { LocalSaveCopy, OutboxEntry, SaveSlotId } from './outbox.js';
import type { PutResult } from './client-types.js';
import { SaveClientBase } from './client-base.js';
import { withSaveDeadline } from './deadline.js';

const KEEPALIVE_LIMIT = 60 * 1024;
const MAX_RETRY_MS = 60_000;
const LEASE_RETRY_MS = 15_000;
const REQUEST_TIMEOUT_MS = 15_000;
const SAVE_TRANSFER_TIMEOUT_MS = 55_000;

export abstract class SaveClientSync<S> extends SaveClientBase<S> {
  protected requestDrain(): void {
    if (this.disposed || this.suspended) return;
    if (this.draining) {
      this.drainAgain = true;
      return;
    }
    void this.drain(true).catch(() => undefined);
  }

  /** Keep an unreadable revision for good: ask the server now, and name it on saves until one is stored. */
  async keepRevision(slotId: SaveSlotId, revision: number | undefined): Promise<void> {
    this.remember(slotId, revision);
    await this.sendKeeps();
  }

  /** Ask the server to keep each remembered revision; one that failed is asked again on the next drain. */
  protected async sendKeeps(): Promise<void> {
    if (this.settings.mode === 'local' || this.disposed || this.suspended) return;
    const { options, fetcher } = this.cloud;
    for (const [slotId, revision] of this.keepRequests) {
      try {
        const response = await this.withDeadline((signal) =>
          fetcher(`${options.baseUrl}${savesPath(options.gameId, slotId)}/revisions/${revision}/keep`, {
            method: 'POST',
            headers: { 'x-save-user': options.userId },
            signal,
          }),
        );
        if (response.status === 429) return;
        // Kept, gone, or refused for good: asking again would not help, and saves still name the revision.
        const settled = response.ok || (response.status >= 400 && response.status < 500 && response.status !== 401);
        if (settled && this.keepRequests.get(slotId) === revision) this.keepRequests.delete(slotId);
      } catch {
        // Offline: the next drain asks again, and the waiting saves still name the revision.
      }
    }
  }

  protected scheduleRetry(delay: number): void {
    if (this.disposed || this.suspended) return;
    const at = this.now() + delay;
    if (this.retryTimer !== undefined && this.retryAt <= at) return;
    if (this.retryTimer !== undefined) clearTimeout(this.retryTimer);
    this.retryAt = at;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      this.retryAt = Infinity;
      void this.drain();
    }, delay);
  }
  protected async withDeadline<T>(
    work: (signal: AbortSignal) => Promise<T>,
    defaultTimeoutMs = REQUEST_TIMEOUT_MS,
  ): Promise<T> {
    return withSaveDeadline(work, this.cloud.options.requestTimeoutMs ?? defaultTimeoutMs, this.activeRequests);
  }

  protected async upload(entry: OutboxEntry, body: ArrayBuffer): Promise<{ response: Response; result: unknown }> {
    return this.withDeadline(
      async (signal) => {
        const response = await this.cloud.fetcher(
          `${this.cloud.options.baseUrl}${savesPath(entry.gameId, entry.slotId)}`,
          {
            method: 'PUT',
            headers: entry.headers,
            body,
            signal,
            keepalive: entry.hidden === true && entry.body.byteLength <= KEEPALIVE_LIMIT,
          },
        );
        const result =
          response.ok || response.status === 409 || response.status === 423 ? await response.json() : undefined;
        return { response, result };
      },
      entry.headers['x-save-format'] === 'ogm-imported-v1' ? SAVE_TRANSFER_TIMEOUT_MS : REQUEST_TIMEOUT_MS,
    );
  }

  protected async sendEntry(entry: OutboxEntry): Promise<PutResult> {
    if (this.suspended || this.disposed) return { state: 'queued' };
    this.sending.add(entry.key);
    try {
      return await this.sendEntryOnce(entry);
    } finally {
      this.sending.delete(entry.key);
    }
  }

  protected async sendEntryOnce(entry: OutboxEntry): Promise<PutResult> {
    try {
      const body = entry.body.buffer.slice(
        entry.body.byteOffset,
        entry.body.byteOffset + entry.body.byteLength,
      ) as ArrayBuffer;
      const { response, result: payload } = await this.upload(entry, body);
      if (response.ok) {
        const result = payload as { revision: number };
        await this.enqueueExclusive(async () => {
          await this.cloud.options.outbox.acknowledge(entry, result.revision);
          if (this.lineage(entry.slotId).has(entry.key)) {
            this.heads.set(entry.slotId, result.revision);
          }
          this.transition(entry.slotId, 'saved_cloud');
          this.lineage(entry.slotId).delete(entry.key);
          // The server now keeps that revision for good.
          if (SaveClientBase.kept(entry.headers) === this.keptRevisions.get(entry.slotId))
            this.keptRevisions.delete(entry.slotId);
        });
        return { state: 'saved_cloud', revision: result.revision };
      }
      if (response.status === 409) {
        const result = payload as { headRevision: number };
        const recorded = await this.enqueueExclusive(async () => {
          if (!(await this.keepConflict(entry))) return false;
          this.conflictHeads.set(entry.slotId, result.headRevision);
          this.transition(entry.slotId, 'conflict');
          return true;
        });
        if (recorded) return { state: 'conflict', headRevision: result.headRevision };
        this.requestDrain();
        return { state: 'queued' };
      }
      if (response.status === 423) {
        const result = payload as { heldBy: string | null };
        const delay = this.cloud.options.leaseRetryMs ?? LEASE_RETRY_MS;
        if (!(await this.cloud.options.outbox.reschedule(entry.key, this.now() + delay))) return { state: 'queued' };
        this.blockedEntries.set(entry.slotId, entry.key);
        this.scheduleRetry(delay);
        this.transition(entry.slotId, 'read_only');
        return { state: 'read_only', heldBy: result.heldBy };
      }
      if (response.status === 422 && SaveClientBase.kept(entry.headers) !== undefined) {
        // The revision to keep is already gone from the server: saving must not stop over it.
        this.keptRevisions.delete(entry.slotId);
        this.keepRequests.delete(entry.slotId);
        const current = await this.cloud.options.outbox.getPending(entry.key);
        if (current) {
          delete current.headers['x-save-migrated-from'];
          await this.cloud.options.outbox.enqueue(current);
        }
        this.requestDrain();
        return { state: 'queued' };
      }
      if (response.status === 413 || response.status === 422) {
        if (!(await this.cloud.options.outbox.getPending(entry.key))) return { state: 'queued' };
        this.blockedEntries.set(entry.slotId, entry.key);
        const state = response.status === 413 ? 'quota' : 'invalid';
        this.transition(entry.slotId, state);
        return { state };
      }
      if (response.status === 401 || response.status === 403) {
        this.heard(response.status);
        if (!(await this.cloud.options.outbox.getPending(entry.key))) return { state: 'queued' };
        this.blockedEntries.set(entry.slotId, entry.key);
        this.transition(entry.slotId, 'read_only');
        return { state: 'read_only', heldBy: null };
      }
    } catch {
      // The entry stays durable and is retried below.
    }

    const attempts = entry.attempts + 1;
    const delay = Math.min(1_000 * 2 ** (attempts - 1), MAX_RETRY_MS);
    if (!(await this.cloud.options.outbox.reschedule(entry.key, this.now() + delay, true))) return { state: 'queued' };
    this.transition(entry.slotId, 'queued');
    this.scheduleRetry(delay);
    return { state: 'queued' };
  }

  protected async recoveryCopy(key: string): Promise<LocalSaveCopy> {
    const copy = await this.cloud.options.outbox.localCopy(key);
    if (
      !copy ||
      copy.kind === 'cache' ||
      copy.userId !== this.cloud.options.userId ||
      copy.gameId !== this.cloud.options.gameId ||
      copy.headers?.['x-save-user'] !== this.cloud.options.userId ||
      copy.headers?.['x-save-branch'] !== this.cloud.options.branchId
    )
      throw new Error('local copy not found');
    return copy;
  }

  /** Move a save that cannot be sent out of the queue, to the copies on this device. */
  private keepConflict(entry: OutboxEntry): Promise<boolean> {
    return this.cloud.options.outbox.recordConflict(entry.key, {
      key: `${entry.key}:conflict`,
      userId: entry.userId,
      branchId: this.cloud.options.branchId,
      headers: entry.headers,
      gameId: entry.gameId,
      slotId: entry.slotId,
      label: `Copy from ${this.cloud.options.deviceId}`,
      body: entry.body,
      createdAt: entry.createdAt,
    });
  }

  /** Nothing is sent while a conflict is open. Keep each waiting save as a copy, so the player can choose any of them. */
  async keepWaiting(slotId: SaveSlotId): Promise<void> {
    await this.enqueueExclusive(async () => {
      if (this.state(slotId) !== 'conflict') return;
      for (const entry of await this.cloud.options.outbox.pending(this.scope()))
        if (entry.slotId === slotId) await this.keepConflict(entry);
    });
  }

  async drain(force = false): Promise<void> {
    if (this.settings.mode === 'local' || this.suspended || this.disposed || this.signedOut) return;
    if (this.draining) return this.draining;
    this.draining = this.exclusive(async () => {
      // Kept revisions are asked for once per drain, just before the first upload, so they go first.
      let keepsAsked = false;
      const blocked = new Set<SaveSlotId>();
      for (const queued of await this.cloud.options.outbox.pending(this.scope())) {
        if (this.suspended || this.disposed) break;
        const entry = await this.cloud.options.outbox.getPending(queued.key);
        if (this.suspended || this.disposed) break;
        if (!entry) continue;
        const blockedKey = this.blockedEntries.get(entry.slotId);
        if (blockedKey && !(await this.cloud.options.outbox.getPending(blockedKey)))
          this.transition(entry.slotId, 'idle');
        if (this.suspended || this.disposed) break;
        // Old, unscoped entries cannot be safely attributed to the signed-in account.
        if (
          entry.userId !== this.cloud.options.userId ||
          entry.gameId !== this.cloud.options.gameId ||
          entry.headers['x-save-branch'] !== this.cloud.options.branchId ||
          entry.headers['x-save-user'] !== this.cloud.options.userId
        )
          continue;
        if (blocked.has(entry.slotId) || ['conflict', 'quota', 'invalid'].includes(this.state(entry.slotId))) continue;
        if (!force && entry.nextAttemptAt > this.now()) {
          blocked.add(entry.slotId);
          this.scheduleRetry(entry.nextAttemptAt - this.now());
          continue;
        }
        if (!keepsAsked) {
          keepsAsked = true;
          await this.sendKeeps();
        }
        const result = await this.sendEntry(entry);
        if (result.state !== 'saved_cloud') blocked.add(entry.slotId);
      }
      if (!keepsAsked) await this.sendKeeps();
    });
    try {
      await this.draining;
    } finally {
      this.draining = undefined;
      if (this.drainAgain && !this.disposed) {
        this.drainAgain = false;
        this.requestDrain();
      }
    }
  }
}
