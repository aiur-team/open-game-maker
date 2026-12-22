import { JoinRejectionSchema, type JoinRejection } from '@ogm/contracts/browser';

import { ApiError } from '../lib/api/client';

/** What the room server says of a room it no longer has. Its code, 522, is also a proxy's for "server unreachable". */
const ROOM_GONE = /^room "[^"]*" (?:not found|is locked)$/u;
const retryDelaysMs = [0, 500, 1_000, 2_000, 4_000];

export type JoinAnswer<T> = { joined: T } | { refused: JoinRejection };

/** What the API or the room answered to a failed join. Undefined when nobody did, so another try can get through. */
export function joinRefusal(error: unknown): JoinRejection | undefined {
  if (error instanceof ApiError) {
    if ((error.body as { error?: unknown } | undefined)?.error === 'room_ended') return { code: 'ROOM_ENDED' };
    return error.status === 429 || error.status >= 500 ? undefined : { code: 'GRANT_INVALID' };
  }
  if (!(error instanceof Error)) return undefined;
  if (ROOM_GONE.test(error.message)) return { code: 'ROOM_ENDED' };
  try {
    const source = error.message.slice(error.message.indexOf('{'), error.message.lastIndexOf('}') + 1);
    return JoinRejectionSchema.safeParse(JSON.parse(source)).data;
  } catch {
    // Never kept or reported: the message can hold the grant.
    return undefined;
  }
}

/**
 * Repeats a join until it gets through or somebody refuses it (#3857). A phone that comes back to the page often has no
 * network yet, and its player still has a place in the room. Undefined once the join is no longer wanted.
 */
export async function untilAnswered<T>(
  join: (tries: number) => Promise<T>,
  wanted: () => boolean,
): Promise<JoinAnswer<T> | undefined> {
  for (let tries = 0; wanted(); tries += 1) {
    try {
      return { joined: await join(tries) };
    } catch (error) {
      const refused = joinRefusal(error);
      // The next try brings a fresh grant.
      const expired = refused?.code === 'GRANT_EXPIRED' && tries === 0;
      if (refused !== undefined && !expired) return { refused };
    }
    await nextTry(retryDelaysMs[Math.min(tries, retryDelaysMs.length - 1)]!);
  }
  return undefined;
}

/** After the delay, or as soon as the network or the player is back. */
function nextTry(delayMs: number): Promise<void> {
  if (delayMs === 0) return Promise.resolve();
  return new Promise((resolve) => {
    const settled = new AbortController();
    const next = () => {
      clearTimeout(timer);
      settled.abort();
      resolve();
    };
    const timer = setTimeout(next, delayMs);
    if (typeof window === 'undefined') return;
    window.addEventListener('online', next, { signal: settled.signal });
    document.addEventListener('visibilitychange', next, { signal: settled.signal });
  });
}
