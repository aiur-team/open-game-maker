import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { z } from 'zod';

/** Where the library keeps the index of which game uses each asset, beside the card index. */
export const USED_IN_PATH = join('index', 'used-in.json');

/** One place a game's shipped code names an asset: the game's slug and a file relative to the game folder. */
export type UsedInEntry = { game: string; file: string; line: number };
/** The shared, frozen usage of an asset no game uses: one empty array per catalogue asset cost ~20 MB (#2133). */
export const NO_USAGE: UsedInEntry[] = Object.freeze([]) as unknown as UsedInEntry[];

const siteSchema = z.object({ file: z.string(), line: z.number().int().positive() });
const gameSchema = z.object({
  /** The commit the game was scanned at, when the scan came from a git checkout. */
  sha: z.string().nullable(),
  /** The repository a full scan read the game from, so a later scan of it can drop the games it no longer holds. */
  source: z.string().optional(),
  builtAt: z.string(),
  assets: z.record(z.string(), z.array(siteSchema)),
});
const indexSchema = z.object({ version: z.literal(1), games: z.record(z.string(), gameSchema) });

export type UsedInGame = z.infer<typeof gameSchema>;
export type UsedInIndex = z.infer<typeof indexSchema>;

/** The saved index, or an empty one when none has been built; a malformed file is an error, not an empty index. */
export async function readUsedIn(root: string): Promise<UsedInIndex> {
  let raw: string;
  try {
    raw = await readFile(join(root, USED_IN_PATH), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { version: 1, games: {} };
    throw error;
  }
  return indexSchema.parse(JSON.parse(raw));
}

/**
 * Replace the scanned games' entries and keep every other game's, so a publish from one repository does not erase
 * the games another repository holds. With `source`, the scan read every game in that repository: its games missing
 * from the scan were deleted or renamed and are dropped. A corrupt saved index is replaced, never merged.
 */
export async function writeUsedIn(
  root: string,
  games: Record<string, UsedInGame>,
  source?: string,
): Promise<UsedInIndex> {
  const current = await readUsedIn(root).catch((error: unknown) => {
    if (error instanceof SyntaxError || error instanceof z.ZodError) return { version: 1 as const, games: {} };
    throw error;
  });
  const kept = Object.entries(current.games).filter(
    ([game, record]) => source === undefined || record.source !== source || game in games,
  );
  const scanned = Object.entries(games).map(([game, record]) => [game, source ? { ...record, source } : record]);
  const next: UsedInIndex = { version: 1, games: Object.fromEntries([...kept, ...scanned]) };
  const directory = join(root, 'index');
  const temporary = join(directory, `.used-in.${process.pid}.${randomUUID()}.tmp`);
  await mkdir(directory, { recursive: true });
  try {
    await writeFile(temporary, `${JSON.stringify(next, null, 2)}\n`);
    await rename(temporary, join(root, USED_IN_PATH));
  } catch (error) {
    await unlink(temporary).catch(() => undefined);
    throw error;
  }
  return next;
}

/** Asset id → every place it is used, ordered by game, file and line. */
export function usedInByAsset(index: UsedInIndex): Map<string, UsedInEntry[]> {
  const byAsset = new Map<string, UsedInEntry[]>();
  for (const game of Object.keys(index.games).sort()) {
    for (const [id, sites] of Object.entries(index.games[game]!.assets)) {
      const list = byAsset.get(id) ?? [];
      list.push(...sites.map((site) => ({ game, file: site.file, line: site.line })));
      byAsset.set(id, list);
    }
  }
  for (const list of byAsset.values())
    list.sort((a, b) => a.game.localeCompare(b.game) || a.file.localeCompare(b.file) || a.line - b.line);
  return byAsset;
}
