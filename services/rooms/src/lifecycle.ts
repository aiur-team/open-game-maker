import { LIMITS, LIMITS_V2 } from '@ogm/contracts';

export type EndReason = 'host-left' | 'owner-closed' | 'idle' | 'revoked' | 'abandoned';

export type RoomTimings = {
  ownerReconnectSec: number;
  playerReconnectSec: number;
  /** A v2 seat's rejoin window in a running match, for every seat including the creator's (#497 §3.6). */
  seatReconnectSec: number;
  /** How long a connected seat of a running per-seat match may send nothing before it is treated as gone (#3379). */
  seatSilentSec: number;
  idleDisposeSec: number;
  /** The same limit for a room without a match, where the players are still sending each other the link (#3857). */
  lobbyIdleSec: number;
  callbackTimeoutMs: number;
  callbackRetryMs: readonly number[];
};

export const DEFAULT_ROOM_TIMINGS: RoomTimings = {
  ownerReconnectSec: LIMITS.ownerReconnectSec,
  playerReconnectSec: LIMITS.playerReconnectSec,
  seatReconnectSec: LIMITS_V2.seatReconnectSec,
  seatSilentSec: 10,
  idleDisposeSec: LIMITS.idleDisposeSec,
  lobbyIdleSec: 15 * 60,
  callbackTimeoutMs: 5_000,
  callbackRetryMs: [250, 1_000, 4_000],
};

export function roomTimings(overrides?: Partial<RoomTimings>): RoomTimings {
  return {
    ...DEFAULT_ROOM_TIMINGS,
    ...overrides,
    callbackRetryMs: overrides?.callbackRetryMs ?? DEFAULT_ROOM_TIMINGS.callbackRetryMs,
  };
}

/**
 * Only a running match waits its full window for a missing player. In a lobby the others want to press Start, and a page
 * that is connected answers within this time or not at all.
 */
export const shortWaitMs = ({ seatReconnectSec }: RoomTimings): number => Math.min(seatReconnectSec, 30) * 1_000;

/** With at least two others there to play on, a running match waits only this long for a missing player. */
export const SEVERAL_WAIT_SEC = 15;

/** `others` are the players who are there and could play on without him. One alone would have nobody to play with. */
export const missingWaitMs = ({ seatReconnectSec }: RoomTimings, others: number): number =>
  (others >= 2 ? Math.min(seatReconnectSec, SEVERAL_WAIT_SEC) : seatReconnectSec) * 1_000;

export const rejoinWaitMs = (
  timings: RoomTimings,
  match: { epoch: string; startAt: number },
  others: number,
): number =>
  match.epoch !== '' && Date.now() >= match.startAt ? missingWaitMs(timings, others) : shortWaitMs(timings);

/**
 * A page that nobody looks at draws no frame, so its game stands still. It has as long as a missing player, and what it
 * was away in the lobby before the match does not count (#3980). A page that is only slow is not away: it has no `since`.
 */
export const awayTooLong = (timings: RoomTimings, startAt: number, since?: number): boolean =>
  since === undefined || Date.now() - Math.max(since, startAt) >= timings.seatReconnectSec * 1_000;

/**
 * Whom a Resume goes on without: the others who are away, once each of them has been for as long as a lost connection may
 * last (#3929). Until somebody presses it, the match waits for them.
 */
export function awayToGiveUp(
  timings: RoomTimings,
  match: { epoch: string; pausedAt: number; startAt: number },
  holds: ReadonlyMap<string, number>,
  resumer: string,
): string[] {
  const away = [...holds].filter(([userId]) => userId !== resumer);
  if (match.epoch === '' || match.pausedAt === 0) return [];
  return away.every(([, since]) => awayTooLong(timings, match.startAt, since)) ? away.map(([userId]) => userId) : [];
}

export async function postEnded(input: {
  apiInternalUrl: string;
  fetchFn: typeof fetch;
  internalSecret: string;
  reason: EndReason;
  retryMs: readonly number[];
  roomId: string;
  timeoutMs: number;
}): Promise<{ endedAt: string; ok: boolean }> {
  const endedAt = new Date().toISOString();
  const url = `${input.apiInternalUrl.replace(/\/$/, '')}/internal/rooms/${encodeURIComponent(input.roomId)}/ended`;

  for (let attempt = 0; attempt <= input.retryMs.length; attempt += 1) {
    try {
      const response = await input.fetchFn(url, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${input.internalSecret}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ reason: input.reason, endedAt }),
        signal: AbortSignal.timeout(input.timeoutMs),
      });
      if (response.ok) return { endedAt, ok: true };
    } catch {
      // Retry below; no environment value or response body is logged.
    }

    const delay = input.retryMs[attempt];
    if (delay !== undefined) {
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }

  return { endedAt, ok: false };
}
