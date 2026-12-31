import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { writeUsedIn, type UsedInGame } from '@ogm/asset-cards';
import { overlayDirectory } from '@ogm/contracts/overlay-layout';

import { gameIdOf, scanGames, type Game } from './assets-export/plan.js';
import { readLock } from './lock.js';
import { scanReferences, usedAt } from './references.js';

function headOf(dir: string): string | null {
  const result = spawnSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' });
  return result.status === 0 ? result.stdout.trim() : null;
}

/**
 * The games a used-in scan reads: the game in `dir` when it holds an asset list, else every game under `dir/games`
 * (an Open-Games checkout).
 */
export async function usedInGames(dir: string): Promise<Game[]> {
  /* An overlay's list and code are in `ogm/`; the fork still names the game. */
  const game = overlayDirectory(dir) ?? dir;
  const lock = await readLock(game);
  if (lock !== null) return [{ id: await gameIdOf(dir), dir: game, lock }];
  return existsSync(join(dir, 'games')) ? scanGames(join(dir, 'games')) : [];
}

/** Each listed asset's places in its game's code, the same scan `gm assets unused` reads; unused entries are left out. */
export async function scanUsedIn(games: Game[], sha?: string | null): Promise<Record<string, UsedInGame>> {
  const result: Record<string, UsedInGame> = {};
  for (const game of games) {
    const references = await scanReferences(game.dir);
    const assets: UsedInGame['assets'] = {};
    for (const entry of game.lock.assets) {
      const sites = usedAt(entry, references);
      if (sites.length > 0) assets[entry.id] = sites;
    }
    result[game.id] = { sha: sha === undefined ? headOf(game.dir) : sha, builtAt: new Date().toISOString(), assets };
  }
  return result;
}

/** What a publish of main read: every game in the published worktree, at that commit, from that repository. */
export type MainScan = { games: Record<string, UsedInGame>; sha: string; source: string };

/** Scan main's games before the build runs their code; a failure is reported and leaves the index alone. */
export async function scanMain(
  work: string,
  sha: string,
  source: string,
  warn: (line: string) => void,
  standaloneId?: string,
) {
  try {
    const games = await usedInGames(work);
    if (standaloneId && games.length === 1) games[0]!.id = standaloneId;
    return { games: await scanUsedIn(games, sha), sha, source } satisfies MainScan;
  } catch (error) {
    warn(`used-in index not rebuilt: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

/**
 * Save a main scan as the library's used-in index, unless main has moved on since: a later publish then owns the
 * index, and an older scan finishing last must not restore stale usage.
 */
export async function saveMain(
  root: string,
  scan: MainScan,
  currentMain: string | null,
  warn: (line: string) => void,
): Promise<void> {
  if (Object.keys(scan.games).length === 0) return;
  if (currentMain !== scan.sha) {
    warn(`used-in index not saved: main moved from ${scan.sha} to ${currentMain ?? 'unknown'}`);
    return;
  }
  await writeUsedIn(root, scan.games, scan.source).catch((error: unknown) =>
    warn(`used-in index not saved: ${error instanceof Error ? error.message : String(error)}`),
  );
}
