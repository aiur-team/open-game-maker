import { gameComeBackSchema, isSaveBytes, type SaveData } from '@ogm/contracts/browser';

/** How long a game in progress may be come back into when the game names no `validFor` (core 3985). */
export const COME_BACK_DEFAULT_MS = 10 * 60_000;

const UNIT_MS = { m: 60_000, h: 3_600_000, d: 86_400_000 } as const;

/** A game's `comeBack` manifest block; a malformed one counts as none, so the game keeps today's start. */
export function comeBackOf(manifest: object) {
  return gameComeBackSchema.safeParse((manifest as { comeBack?: unknown }).comeBack).data;
}

export function comeBackWindowMs(manifest: object): number {
  const validFor = comeBackOf(manifest)?.validFor;
  if (!validFor) return COME_BACK_DEFAULT_MS;
  return Number(validFor.slice(0, -1)) * UNIT_MS[validFor.at(-1) as keyof typeof UNIT_MS];
}

/** Whether a save handed to a game that names its run still has one: then the player comes back to the middle of play. */
export function holdsRun(manifest: object, save: SaveData<unknown> | undefined): boolean {
  const data = save?.data;
  if (isSaveBytes(data) || typeof data !== 'object' || data === null) return false;
  return comeBackOf(manifest)?.run?.some((field) => (data as Record<string, unknown>)[field] != null) ?? false;
}

/**
 * The save a start hands to a game that names its run: whole while it is recent, else without the run, so the game
 * opens at its title and keeps what the player earned. An unknown save time counts as old.
 */
export function comeBackSave(
  manifest: object,
  save: SaveData<unknown>,
  savedAt: number | undefined,
  now = Date.now(),
): SaveData<unknown> {
  const run = comeBackOf(manifest)?.run;
  if (!run) return save;
  if (savedAt !== undefined && now - savedAt <= comeBackWindowMs(manifest)) return save;
  const { data } = save;
  if (isSaveBytes(data) || typeof data !== 'object' || data === null || Array.isArray(data)) return save;
  if (!run.some((field) => field in data)) return save;
  const kept: Record<string, unknown> = { ...(data as Record<string, unknown>) };
  for (const field of run) delete kept[field];
  return { ...save, data: kept };
}
