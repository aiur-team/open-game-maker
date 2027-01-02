import { isSaveBytes, type SaveData } from '@ogm/contracts/browser';

/** By away key: the stored save the running game goes on from. */
const stored = new Map<string, string>();
/** The stored save that one save object goes on from. Only a save taken on leaving has one, never an autosave. */
const origins = new WeakMap<SaveData<unknown>, string>();
/** When the player left the run in a save read from a note: written again it stays as old as it is (#5229). */
const leftAt = new WeakMap<SaveData<unknown>, number>();
/** The longest the player was away (ms) before a page loaded and read this save from the note. */
const awayFor = new WeakMap<SaveData<unknown>, number>();

/** By away key: the save (its fingerprint) whose run a start left out as over. Every later note says so too (#5378). */
const overRuns = new Map<string, string>();

/** By away key: the player tries a failed start again, so the note is for the next frame, not for the one that goes. */
export const leavesAgain = new Set<string>();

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
  /** How long the player had been away from `save` when a page read it: `at` counts anew once they saw that page. */
  awayFor?: number;
  /** The save (its fingerprint) whose run was over at an earlier start. It need not be in the note. */
  over?: string;
  /** The stored save (its fingerprint) that `save` goes on from. Without it the origin of `save` is unknown. */
  after?: string;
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
    ...(save && origins.has(save) ? { after: origins.get(save) } : {}),
    ...(save && leftAt.has(save) ? { at: leftAt.get(save) } : {}),
    ...(save && awayFor.has(save) ? { awayFor: awayFor.get(save) } : {}),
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
    const key = storageKey(gameId, playerId);
    const value: unknown = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    if (typeof value !== 'object' || value === null) return undefined;
    const snapshot = value as Partial<AwaySnapshot>;
    if (typeof snapshot.over === 'string') overRuns.set(key, snapshot.over);
    // A save from another build may not restore; the player then starts this build paused instead.
    const left = {
      ...(typeof snapshot.at === 'number' ? { at: snapshot.at } : {}),
      ...(snapshot.inPlay === false ? { inPlay: false } : {}),
    };
    if (snapshot.buildId !== buildId) return { buildId, ...left };
    if (scope && (!scope.userId || snapshot.userId !== scope.userId || snapshot.branch !== scope.branch))
      return { buildId, ...left };
    if (!snapshot.save) return { buildId, ...left };
    const after = typeof snapshot.after === 'string' ? { after: snapshot.after } : {};
    if (after.after !== undefined) origins.set(snapshot.save, after.after);
    if (left.at !== undefined) {
      leftAt.set(snapshot.save, left.at);
      awayFor.set(snapshot.save, Math.max(snapshot.awayFor ?? 0, Date.now() - left.at));
    }
    return { buildId, save: snapshot.save, ...after, ...left };
  } catch {
    return undefined;
  }
}

/**
 * When the player left the run in a note, for a game whose run is over after `windowMs`. Undefined, an unknown time,
 * when it was over at an earlier load: that page could not say so, as the game had not named its run yet (#5368).
 */
export function runLeftAt({ save, at = Date.now() }: AwaySnapshot, windowMs: number): number | undefined {
  return save && (awayFor.get(save) ?? 0) > windowMs ? undefined : at;
}

export function writeAway(key: string, snapshot: AwaySnapshot): void {
  try {
    // Not with a save the game wrote or the player loaded: it can read the same as the old one, and is meant.
    const old = !snapshot.save || awayFor.has(snapshot.save);
    const over = old && overRuns.has(key) ? { over: overRuns.get(key) } : {};
    const { save, ...marker } = { ...snapshot, ...over, at: snapshot.at ?? Date.now() };
    const safe = save && isSaveBytes(save.data) ? marker : { ...marker, ...(save ? { save } : {}) };
    sessionStorage.setItem(key, JSON.stringify(safe));
  } catch {
    // A full or blocked store still pauses; only the reload restore is lost.
  }
}

export function leaveAgain(key: string, snapshot: AwaySnapshot): void {
  writeAway(key, snapshot);
  leavesAgain.add(key);
}

export function clearAway(key: string): void {
  try {
    sessionStorage.removeItem(key);
  } catch {
    // Nothing was stored.
  }
}

/** Tells one save from another without keeping it a second time: its length and two 32-bit sums of its text. */
function fingerprint({ saveSchemaVersion, data }: SaveData<unknown>): string | undefined {
  if (isSaveBytes(data)) return undefined;
  const text = JSON.stringify([saveSchemaVersion, data]);
  let a = 0x811c9dc5;
  let b = 5381;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    a = Math.imul(a ^ code, 0x01000193);
    b = Math.imul(b, 33) ^ code;
  }
  return `${text.length}.${(a >>> 0).toString(36)}.${(b >>> 0).toString(36)}`;
}

/** Remembers the save on this device that the running game goes on from; undefined when that is unknown. */
export function rememberStored(key: string, save: SaveData<unknown> | undefined): void {
  const print = save && fingerprint(save);
  if (print === undefined) stored.delete(key);
  else stored.set(key, print);
}

/** The same for a save just stored here or loaded by the player. Whatever it holds is wanted, also an old run. */
export function rememberPersisted(key: string, save: SaveData<unknown>): void {
  rememberStored(key, save);
  overRuns.delete(key);
}

/** Marks a save just taken from the running game as the successor of the stored one. */
export function markSuccessor(key: string, save: SaveData<unknown>): void {
  const print = stored.get(key);
  if (print !== undefined) origins.set(save, print);
}

export const sameSave = (one: SaveData<unknown>, other: SaveData<unknown>): boolean => {
  const print = fingerprint(one);
  return print !== undefined && print === fingerprint(other);
};

/** Whether the away save went on from exactly this stored save, so it may follow it. */
export const wentOnFrom = (away: AwaySnapshot, save: SaveData<unknown>): boolean =>
  away.after !== undefined && away.after === fingerprint(save);

export const runIsOver = (key: string, save: SaveData<unknown>): boolean =>
  overRuns.has(key) && overRuns.get(key) === fingerprint(save);

export function rememberOver(key: string, save: SaveData<unknown>): void {
  const print = fingerprint(save);
  if (print !== undefined) overRuns.set(key, print);
}
