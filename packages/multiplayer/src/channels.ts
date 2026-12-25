import type { Seat } from './seats.js';

/**
 * How a channel delivers. It belongs to the channel and not to the single call, so nobody can put a position in the
 * queue behind a lost message by accident.
 *
 * - `reliable-ordered`: everything arrives, in the order it was sent. For joins, hits and items.
 * - `newest-wins`: a message may be lost, and one that is older than what already arrived is dropped, never queued. For
 *   positions and other values that the next message replaces anyway.
 */
export type Delivery = 'reliable-ordered' | 'newest-wins';

export interface ChannelSpec {
  readonly delivery: Delivery;
  /** The largest single message. */
  readonly maxBytes: number;
  /** The most messages one player may send on this channel in a second. */
  readonly perSecond: number;
}

/** `leader` is resolved by the room when the message passes it, so it stays right while the leader changes. */
export type Recipient = 'others' | 'leader' | Seat;

export interface SendOptions {
  /** Default `others`: everybody else, watchers included. */
  readonly to?: Recipient;
  /**
   * Newest-wins channels only: what this message replaces. Two objects on one channel need two keys, or the position of
   * one drops the position of the other. Default: the whole channel is one value.
   */
  readonly key?: number;
}

export type SendRefusal =
  /** The room cannot be reached, or this device is back and waits for `start`. */
  | 'not-connected'
  /** Channels of the manifest carry data only while a match runs. */
  | 'no-match'
  /** A watcher sends nothing. */
  | 'no-seat'
  | 'unknown-channel'
  | 'too-large'
  | 'too-fast';

export type SendResult = { readonly ok: true } | { readonly ok: false; readonly why: SendRefusal };

export interface Message {
  /** The sender's seat, stamped by the room and never taken from the message. */
  readonly from: Seat;
  readonly channel: string;
  readonly data: Uint8Array;
}
