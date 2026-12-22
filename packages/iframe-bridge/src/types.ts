import type { Envelope } from '@ogm/contracts/bridge';
export type Validator = (raw: unknown) => Envelope<string, unknown> | null;
// prettier-ignore
export type BridgeStats = { dropped: { tooLarge: number; rateLimited: number; invalid: number }; sent: number; received: number };
export interface Bridge {
  ready: Promise<void>;
  /** Deferred writes resolve to whether the message was posted. Ordinary sends post immediately. */
  send(env: Envelope<string, unknown>): void | Promise<boolean>;
  request<R = Envelope<string, unknown>>(env: Envelope<string, unknown>, timeoutMs?: number): Promise<R>;
  close(): void;
  stats(): BridgeStats;
}
