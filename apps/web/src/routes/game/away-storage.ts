import { isSaveBytes, type SaveData } from '@ogm/contracts/browser';

export type AwayScope = { userId: string; branch: string };
/** `at`: when the player left (ms); a coming-back rule judges the save's age by it (core 3985). */
export type AwaySnapshot = {
  buildId: string;
  userId?: string;
  branch?: string;
  save?: SaveData<unknown>;
  at?: number;
  /**
   * False unless the game said the player was in play: the next start is an ordinary one, to the game's own title,
   * without the pause menu. A game that never says counts as in menus (#4945).
   */
  inPlay?: boolean;
};

export function scopedAway(
  buildId: string,
  save: SaveData<unknown> | undefined,
  userId?: string,
  branch?: string,
  inPlay?: boolean,
): AwaySnapshot {
  return {
    buildId,
    ...(userId === undefined || branch === undefined ? {} : { userId, branch }),
    ...(save ? { save } : {}),
    ...(inPlay === true ? {} : { inPlay: false }),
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
    const left = {
      ...(typeof snapshot.at === 'number' ? { at: snapshot.at } : {}),
      ...(snapshot.inPlay === false ? { inPlay: false } : {}),
    };
    if (snapshot.buildId !== buildId) return { buildId, ...left };
    if (scope && (!scope.userId || snapshot.userId !== scope.userId || snapshot.branch !== scope.branch))
      return { buildId, ...left };
    return { buildId, ...(snapshot.save ? { save: snapshot.save } : {}), ...left };
  } catch {
    return undefined;
  }
}

export function writeAway(key: string, snapshot: AwaySnapshot): void {
  try {
    const { save, ...marker } = { ...snapshot, at: Date.now() };
    const safe = save && isSaveBytes(save.data) ? marker : { ...marker, ...(save ? { save } : {}) };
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
