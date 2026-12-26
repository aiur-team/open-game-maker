/** The save of an earlier visit, as the game wrote it. */
export type EarlierSave = { saveSchemaVersion: number; data: Record<string, unknown> };

type ReturningManifest = { comeBack?: { run?: readonly string[] } };

/** The first step of a play that comes back to an old save. */
export const RETURN_STEP = 'come back to an old save';

/**
 * A save worth coming back to: the app drops the manifest's `comeBack.run` fields from an old one, so it must hold one.
 * Goblin Cellar loaded such a save as no run at all and stood still for every returning player, while this check, which
 * always played as a new player, passed it.
 */
export function earlierSave(manifest: ReturningManifest, value: unknown): EarlierSave | undefined {
  const save = value as Partial<EarlierSave> | null | undefined;
  const data = save?.data;
  if (typeof save?.saveSchemaVersion !== 'number' || typeof data !== 'object' || data === null) return undefined;
  if (!manifest.comeBack?.run?.some((field) => field in data)) return undefined;
  return { saveSchemaVersion: save.saveSchemaVersion, data };
}

/** The saves API for that player. The save is older than any `validFor`, so the app itself takes the run out. */
export function earlierSaveAnswer(save: EarlierSave | undefined, buildId: string, path: string): unknown {
  if (path === '/saves')
    return {
      slots: save
        ? [
            {
              slotId: 'auto',
              kind: 'auto',
              headRevision: 1,
              savedAt: '2000-01-01T00:00:00.000Z',
              buildId,
              status: 'ok',
              olderCompatible: [1],
              earlierRevisions: [],
            },
          ]
        : [],
    };
  if (path === '/saves/auto') return save;
}

type SavePage = { evaluate<T>(run: () => Promise<T>): Promise<T> };

/** Ask the running game for its save, through the shell's test hook. */
export async function captureEarlierSave(
  page: SavePage,
  manifest: ReturningManifest,
): Promise<EarlierSave | undefined> {
  if (!manifest.comeBack) return undefined;
  const value = await page
    .evaluate(async () => {
      const host = window as unknown as { __ogmHost?: { game?: { captureSave?: () => Promise<unknown> } } };
      return host.__ogmHost?.game?.captureSave?.();
    })
    .catch(() => undefined);
  return earlierSave(manifest, value);
}
