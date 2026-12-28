import type { NetClientMessage, RoomClientMessage } from '@ogm/contracts';

/** The sender's seat and event source are the room's, never the payload's (#497 §4.4). */
export function restamp(message: NetClientMessage, seat: number): NetClientMessage {
  switch (message.t) {
    case 'net.inputs':
    case 'net.state':
    case 'net.timing':
      return { ...message, seat };
    case 'net.event':
      return { ...message, from: seat };
    default:
      return message;
  }
}

export function payloadOf(message: { t: string }): object {
  return Object.fromEntries(Object.entries(message).filter(([key]) => key !== 't'));
}

export function normalizePayload(type: string, payload: unknown): object {
  if (type !== 'input' || payload === null || typeof payload !== 'object') return payload as object;
  const frame = (payload as { f?: unknown }).f;
  if (frame === null || typeof frame !== 'object') return payload as object;
  const source = frame as Record<string, unknown>;
  return {
    f: {
      seq: source.seq,
      tick: source.tick,
      axes: source.axes,
      buttons: source.buttons,
    },
  };
}

export function withoutType(message: Extract<RoomClientMessage, { t: 'snapshot' | 'event' }>): object {
  return message.t === 'snapshot'
    ? { seq: message.seq, tick: message.tick, data: message.data }
    : { seq: message.seq, data: message.data };
}

/** Whether a draft's address belongs to the origin that serves the games. */
export function isGamesUrl(value: string, gamesOrigin: string): boolean {
  try {
    const sameOrigin = new URL(value).origin === new URL(gamesOrigin).origin;
    return sameOrigin && value.startsWith(gamesOrigin.replace(/\/$/, ''));
  } catch {
    return false;
  }
}
