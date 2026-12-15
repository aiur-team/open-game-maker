import { isSaveBytes, type SaveData } from '@ogm/contracts/browser';

/** How often play checks for a lost focus it gets no event for: the iOS app switcher while the game frame has focus. */
export const FOCUS_POLL_MS = 500;

export type AwayScope = { userId: string; branch: string };
export type AwaySnapshot = { buildId: string; userId?: string; branch?: string; save?: SaveData<unknown> };

export function scopedAway(
  buildId: string,
  save: SaveData<unknown> | undefined,
  userId?: string,
  branch?: string,
): AwaySnapshot {
  return {
    buildId,
    ...(userId === undefined || branch === undefined ? {} : { userId, branch }),
    ...(save ? { save } : {}),
  };
}

export const storageKey = (gameId: string, playerId?: string) =>
  playerId === undefined ? `ogm.away.${gameId}` : `ogm.away.player.${JSON.stringify([playerId, gameId])}`;

export function readAway(
  gameId: string,
  buildId: string,
  playerOrScope?: string | AwayScope,
  scope?: AwayScope,
): AwaySnapshot | undefined {
  try {
    const playerId = typeof playerOrScope === 'string' ? playerOrScope : undefined;
    scope ??= typeof playerOrScope === 'object' ? playerOrScope : undefined;
    const value: unknown = JSON.parse(sessionStorage.getItem(storageKey(gameId, playerId)) ?? 'null');
    if (typeof value !== 'object' || value === null) return undefined;
    const snapshot = value as Partial<AwaySnapshot>;
    // A save from another build may not restore; the player then starts this build paused instead.
    if (snapshot.buildId !== buildId) return { buildId };
    if (scope && (!scope.userId || snapshot.userId !== scope.userId || snapshot.branch !== scope.branch))
      return { buildId };
    return { buildId, ...(snapshot.save ? { save: snapshot.save } : {}) };
  } catch {
    return undefined;
  }
}

export function writeAway(key: string, snapshot: AwaySnapshot): void {
  try {
    const { save, ...marker } = snapshot;
    const safe = save && isSaveBytes(save.data) ? marker : snapshot;
    sessionStorage.setItem(key, JSON.stringify(safe));
  } catch {
    // A full or blocked store still pauses; only the reload restore is lost.
  }
}

export function clearAway(key: string): void {
  try {
    sessionStorage.removeItem(key);
  } catch {
    // Nothing was stored.
  }
}
