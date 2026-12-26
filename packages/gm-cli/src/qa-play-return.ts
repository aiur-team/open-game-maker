/*
 * The app drops the manifest's `comeBack.run` fields from an old save. Goblin Cellar loaded what was left as no run at
 * all and stood still for every returning player, while the play check, always a new player, passed it. So the check's
 * second play comes back with the first play's save.
 */

/** The save of an earlier visit, as the game wrote it. */
export type EarlierSave = { saveSchemaVersion: number; data: Record<string, unknown> };

/** What one viewport leaves for the next: portrait plays as a new player, landscape comes back to portrait's save. */
export type ViewportState = { stalled: boolean; priorGameFailure: boolean; backstop?: number; earlier?: EarlierSave };

const RETURN_STEP = 'come back to an old save';

export const firstSteps = (earlier: EarlierSave | undefined): string[] => (earlier ? [RETURN_STEP] : []);

/** A viewport's line in the report; it says when the play was a return. */
export const viewportLine = (item: { viewport: string; path?: string[] }, line: string): string =>
  `${item.viewport}${item.path?.[0] === RETURN_STEP ? `, ${RETURN_STEP}` : ''}: ${line}`;

/** A save worth coming back to holds a run for the app to drop. */
export function earlierSave(manifest: object, value: unknown): EarlierSave | undefined {
  const { comeBack } = manifest as { comeBack?: { run?: readonly string[] } };
  const save = value as Partial<EarlierSave> | null | undefined;
  const data = save?.data;
  if (typeof save?.saveSchemaVersion !== 'number' || typeof data !== 'object' || data === null) return undefined;
  if (!comeBack?.run?.some((field) => field in data)) return undefined;
  return { saveSchemaVersion: save.saveSchemaVersion, data };
}

/** The saves API for that player. The save is older than any `validFor`, so the app itself takes the run out. */
export function earlierSaveAnswer(
  save: EarlierSave,
  request: { buildId: string; method: string; path: string },
): { status: number; body: unknown } | undefined {
  if (request.method !== 'GET') return undefined;
  if (request.path === '/saves/auto') return { status: 200, body: save };
  if (request.path !== '/saves') return undefined;
  const slot = { slotId: 'auto', kind: 'auto', headRevision: 1, buildId: request.buildId, status: 'ok' };
  const slots = [{ ...slot, savedAt: '2000-01-01T00:00:00.000Z', olderCompatible: [1], earlierRevisions: [] }];
  return { status: 200, body: { slots } };
}

/** Ask the running game for its save, through the shell's test hook. */
export async function captureEarlierSave(
  page: { evaluate<T>(run: () => Promise<T>): Promise<T> },
  manifest: object,
): Promise<EarlierSave | undefined> {
  const value = await page
    .evaluate(async () => {
      const host = window as unknown as { __ogmHost?: { game?: { captureSave?: () => Promise<unknown> } } };
      return host.__ogmHost?.game?.captureSave?.();
    })
    .catch(() => undefined);
  return earlierSave(manifest, value);
}
