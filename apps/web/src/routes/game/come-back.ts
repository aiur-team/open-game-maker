import { isSaveBytes, type GameManifest, type SaveData } from '@ogm/contracts/browser';

/** How long a game in progress may be come back into when the game names no `validFor` (core 3985). */
export const COME_BACK_DEFAULT_MS = 10 * 60_000;

const UNIT_MS = { m: 60_000, h: 3_600_000, d: 86_400_000 } as const;

export function comeBackWindowMs(manifest: Pick<GameManifest, 'comeBack'>): number {
  const validFor = manifest.comeBack?.validFor;
  if (!validFor) return COME_BACK_DEFAULT_MS;
  return Number(validFor.slice(0, -1)) * UNIT_MS[validFor.at(-1) as keyof typeof UNIT_MS];
}

/**
 * The save a start hands to a game that names its run: whole while it is recent, else without the run, so the game
 * opens at its title and keeps what the player earned. An unknown save time counts as old.
 */
export function comeBackSave(
  manifest: Pick<GameManifest, 'comeBack'>,
  save: SaveData<unknown>,
  savedAt: number | undefined,
  now = Date.now(),
): SaveData<unknown> {
  const run = manifest.comeBack?.run;
  if (!run) return save;
  if (savedAt !== undefined && now - savedAt <= comeBackWindowMs(manifest)) return save;
  const { data } = save;
  if (isSaveBytes(data) || typeof data !== 'object' || data === null || Array.isArray(data)) return save;
  if (!run.some((field) => field in data)) return save;
  const kept: Record<string, unknown> = { ...(data as Record<string, unknown>) };
  for (const field of run) delete kept[field];
  return { ...save, data: kept };
}
