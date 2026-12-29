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
  /**
   * The largest single message. Keep newest-wins under about 1,100 bytes: then it fits one datagram and can take a path
   * that does not wait for lost packets.
   */
  readonly maxBytes: number;
  /**
   * The most messages one player may send to one receiver in a second. `others` counts once for each of them. Counted
   * this way, an engine that sends one packet to every player gets no less than one that sends a single `others`.
   */
  readonly perSecond: number;
}

/** `leader` is resolved by the room when the message passes it, so it stays right while the leader changes. */
export type Recipient = 'others' | 'leader' | Seat;

export interface SendOptions {
  /** Default `others`: everybody else, watchers included. */
  readonly to?: Recipient;
  /**
   * Newest-wins channels only: what this message replaces. Two objects on one channel need two keys, or the position of
   * one drops the position of the other. It counts for each receiver: a message to seat 1 never replaces one to seat 2.
   * Default: the whole channel is one value.
   */
  readonly key?: number;
}

export type SendRefusal =
  /** The room cannot be reached, or this device is back and waits for `start`. Nobody keeps the message. */
  | 'not-connected'
  /** Channels of the manifest carry data only while a match runs. */
  | 'no-match'
  /** A watcher sends nothing. */
  | 'no-seat'
  | 'unknown-channel'
  | 'too-large'
  /**
   * Over the channel's rate. The module holds a reliable message and sends it in its turn, up to as many as the channel
   * may send in a second, so it waits a second at most. Only what is beyond that is refused, and then something is
   * missing from the order. A newest-wins message is refused at once: a newer one follows anyway.
   */
  | 'too-fast';

/** `ok` also when the module holds the message for a moment. See `too-fast`. */
export type SendResult = { readonly ok: true } | { readonly ok: false; readonly why: SendRefusal };

export interface Message {
  /** The sender's seat, stamped by the room and never taken from the message. */
  readonly from: Seat;
  readonly channel: string;
  readonly data: Uint8Array;
}
