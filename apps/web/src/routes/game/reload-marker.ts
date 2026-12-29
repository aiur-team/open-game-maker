/*
 * Tells a page the system reloaded mid-play (on iOS, a page killed for memory) from a player who left. Play writes a
 * marker every flush; a clean leave removes it; a new session that finds a fresh one for the same game counts a reload.
 * The marker also carries reloads not yet sent, so a page killed again before its first summary loses none.
 * ponytail: one marker per browser (localStorage, which an installed web app keeps too), so a second tab opening the
 * same game within 30 s of play in the first counts one (or reports the first tab's waiting count too). A count that
 * waits through a clean leave is reported with the game's next session, under that session's build and date. A page
 * killed in the background has usually not written for over 30 s and is not counted.
 */
const KEY = 'ogm.in-match';
const WINDOW_MS = 30_000;
const MOST = 10;

type Store = () => Storage;

function attempt<T>(run: () => T, fallback: T): T {
  try {
    return run();
  } catch {
    return fallback;
  }
}

function read(storage: Store): { gameId?: unknown; t?: unknown; pending?: unknown } {
  const marker = attempt(() => JSON.parse(storage().getItem(KEY) ?? 'null') as unknown, null);
  return marker && typeof marker === 'object' ? marker : {};
}

/** While playing: the game is in play now, with this many reloads not yet sent. */
export function seenInMatch(storage: Store, gameId: string, now: number, pending = 0): void {
  attempt(() => storage().setItem(KEY, JSON.stringify({ gameId, t: now, pending })), undefined);
}

/** A clean leave. Reloads not yet sent wait for the next session of the game, which does not count one itself. */
export function leftMatch(storage: Store, gameId: string, pending = 0): void {
  if (pending > 0) seenInMatch(storage, gameId, 0, pending);
  else attempt(() => storage().removeItem(KEY), undefined);
}

/** One play session's marker: counts at its start, refreshes while playing, and is removed by a clean leave. */
export function playMarker(gameId: string, storage: Store = () => localStorage) {
  let pending = reloadsAtStart(storage, gameId, Date.now());
  const seen = () => seenInMatch(storage, gameId, Date.now(), pending);
  seen();
  return {
    /** The reloads to send in the summary now being sent; from here on they count as sent. */
    take() {
      const value = pending;
      pending = 0;
      seen();
      return value;
    },
    seen,
    left: () => leftMatch(storage, gameId, pending),
  };
}

/** At a session start: the reloads of this game to report, counting one if its last session was cut off < 30 s ago. */
export function reloadsAtStart(storage: Store, gameId: string, now: number): number {
  const { gameId: seenGame, t, pending } = read(storage);
  if (seenGame !== gameId) return 0;
  const carried = typeof pending === 'number' && Number.isInteger(pending) && pending > 0 ? pending : 0;
  const reloaded = typeof t === 'number' && now >= t && now - t < WINDOW_MS ? 1 : 0;
  return Math.min(MOST, carried + reloaded);
}
