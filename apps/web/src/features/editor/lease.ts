import { withDeadline } from '../../lib/api/deadline';
import { awakeInterval, onAwakeChange } from '../../lib/awake';
import type { Lease, LeaseResult } from './api';

const INITIAL_ACQUIRE_RETRIES = 2;
const INITIAL_ACQUIRE_RETRY_MS = 250;

/** Why nothing can be edited here any more. */
export const lostTo = (holder?: string) => (holder ? `Editing moved to ${holder}` : 'The edit lease was lost');

type LeaseApi = {
  acquire(): Promise<LeaseResult>;
  heartbeat(token: number, signal: AbortSignal): Promise<LeaseResult>;
  release(token: number): Promise<LeaseResult>;
};

export type LeaseControllerOptions = {
  api: LeaseApi;
  heartbeatMs?: number;
  onLost(holder: string): void;
  onError?(message: string): void;
  onRecovered?(): void;
};

export class LeaseController {
  private lease: Lease | undefined;
  private stopTimer: (() => void) | undefined;
  private stopped = true;
  private beating: Promise<LeaseResult | undefined> | undefined;
  private generation = 0;

  constructor(private readonly options: LeaseControllerOptions) {}

  get token(): number | undefined {
    return this.lease?.token;
  }

  async start(): Promise<LeaseResult> {
    if (!this.stopped) await this.stop();
    this.stopped = false;
    const generation = ++this.generation;
    let result = await this.acquire(generation);
    /* Somebody else is editing. It is this session's turn once they leave, or once their lease runs out. */
    while (!result.ok && result.kind === 'lease-lost' && !this.stopped && generation === this.generation) {
      this.report(result);
      await this.nextBeat();
      result = await this.acquire(generation);
    }
    if (this.stopped || generation !== this.generation) {
      if (result.ok) await this.options.api.release(result.lease.token);
      return result;
    }
    if (!result.ok) {
      this.stopped = true;
      this.report(result);
      return result;
    }

    this.lease = result.lease;
    this.stopTimer = this.startHeartbeats();
    return result;
  }

  private async acquire(generation: number): Promise<LeaseResult> {
    let result = await this.options.api.acquire();
    for (let attempt = 0; !result.ok && result.kind === 'retryable' && attempt < INITIAL_ACQUIRE_RETRIES; attempt++) {
      this.report(result);
      await new Promise((resolve) => setTimeout(resolve, INITIAL_ACQUIRE_RETRY_MS * 2 ** attempt));
      if (this.stopped || generation !== this.generation) return result;
      result = await this.options.api.acquire();
    }
    return result;
  }

  /** Waits without asking while the tab sleeps. Never ends once this has stopped. */
  private async nextBeat(): Promise<void> {
    await new Promise<void>((resolve) => {
      this.stopTimer = awakeInterval(resolve, this.options.heartbeatMs ?? 15_000);
    });
    this.clearHeartbeats();
  }

  async stop(): Promise<void> {
    this.generation += 1;
    if (this.stopped) return;
    this.stopped = true;
    this.clearHeartbeats();
    const token = this.lease?.token;
    this.lease = undefined;
    if (token === undefined) return;
    const result = await this.options.api.release(token);
    if (!result.ok) this.report(result);
  }

  /* No heartbeats while the tab sleeps; one at once on wake takes the lease back if nobody else has it. */
  private startHeartbeats(): () => void {
    const beat = () => void this.renew();
    const stopInterval = awakeInterval(beat, this.options.heartbeatMs ?? 15_000);
    const stopWake = onAwakeChange((awake) => {
      if (awake) beat();
    });
    return () => {
      stopInterval();
      stopWake();
    };
  }

  private clearHeartbeats(): void {
    this.stopTimer?.();
    this.stopTimer = undefined;
  }

  /** Asks for the lease again now. Nothing when it has ended. */
  renew(): Promise<LeaseResult | undefined> {
    this.beating ??= this.heartbeat().finally(() => (this.beating = undefined));
    return this.beating;
  }

  private async heartbeat(): Promise<LeaseResult | undefined> {
    const token = this.lease?.token;
    if (this.stopped || token === undefined) return;
    const result = await this.beat(token);
    if (result.ok) {
      this.lease = result.lease;
      this.options.onRecovered?.();
      return result;
    }
    this.report(result);
    if (result.kind === 'lease-lost') {
      this.stopped = true;
      this.lease = undefined;
      this.clearHeartbeats();
    }
    return result;
  }

  /** On a connection that died without a word, a request can hang for minutes, and the lease would run out. */
  private async beat(token: number): Promise<LeaseResult> {
    try {
      const result = await withDeadline(undefined, (signal) => this.options.api.heartbeat(token, signal));
      if (result.ok && result.lease?.token !== token) throw new Error('Not an answer of the lease API');
      return result;
    } catch (error) {
      return { ok: false, kind: 'retryable', message: error instanceof Error ? error.message : 'network error' };
    }
  }

  private report(result: Exclude<LeaseResult, { ok: true }>): void {
    if (result.kind === 'lease-lost') this.options.onLost(result.holder);
    else this.options.onError?.(result.message);
  }
}
