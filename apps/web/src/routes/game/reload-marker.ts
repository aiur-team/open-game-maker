/*
 * Tells a page the system reloaded mid-play (on iOS, a page killed for memory) from a player who left. Play writes a
 * marker every flush; a clean leave removes it; a new session that finds a fresh one for the same game counts a reload.
 * ponytail: one marker per browser, so two games played in two tabs at once can miss a reload. A page killed while in
 * the background has usually not written for over 30 s and is not counted either.
 */
const KEY = 'ogm.in-match';
const WINDOW_MS = 30_000;

function attempt<T>(run: () => T, fallback: T): T {
  try {
    return run();
  } catch {
    return fallback;
  }
}

export function seenInMatch(storage: () => Storage, gameId: string, now: number): void {
  attempt(() => storage().setItem(KEY, JSON.stringify({ gameId, t: now })), undefined);
}

export function leftMatch(storage: () => Storage): void {
  attempt(() => storage().removeItem(KEY), undefined);
}

/** At a session start: whether the last one of this game was cut off less than 30 s ago. Reads the marker once. */
export function reloadedMidMatch(storage: () => Storage, gameId: string, now: number): boolean {
  const marker = attempt(() => JSON.parse(storage().getItem(KEY) ?? 'null') as unknown, null);
  leftMatch(storage);
  if (!marker || typeof marker !== 'object') return false;
  const { gameId: seenGame, t } = marker as { gameId?: unknown; t?: unknown };
  return seenGame === gameId && typeof t === 'number' && now >= t && now - t < WINDOW_MS;
}
