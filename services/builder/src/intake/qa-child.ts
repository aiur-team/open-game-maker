import { readFileSync } from 'node:fs';

/**
 * The one QA test game whose first-playable child is built for real (#3256): the id in the host file that
 * OGM_QA_FIRST_PLAYABLE_FILE names. A missing, empty or unreadable file turns it off.
 */
export function qaFirstPlayableGame(file?: string): string | undefined {
  if (!file) return undefined;
  try {
    return readFileSync(file, 'utf8').trim() || undefined;
  } catch {
    return undefined;
  }
}

/** A test game's planner children stay parked, except the named QA game's first playable (#3256). */
export function parkedQaChild(game: { id: string; test: boolean }, plan: string, qaFile?: string): boolean {
  if (!game.test || game.id !== qaFirstPlayableGame(qaFile)) return game.test;
  try {
    return (JSON.parse(plan) as { _firstPlayable?: unknown })._firstPlayable !== true;
  } catch {
    return true;
  }
}
