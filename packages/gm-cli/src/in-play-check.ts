import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const SOURCE = /\.(ts|tsx|js|mjs|lua)$/;
const SAYS = /setInPlay\s*\?*\.?\s*\(|ogm\.inPlay\s*\(/;
const SKIP = new Set(['node_modules', 'dist', 'test', 'tests', '.git']);

function says(dir: string): boolean {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (says(path)) return true;
    } else if (SOURCE.test(name) && !/\.(test|spec)\./.test(name) && SAYS.test(readFileSync(path, 'utf8'))) return true;
  }
  return false;
}

/**
 * A game that never says whether the player is in play counts as in its menus: coming back opens its own title, never
 * the pause menu (#4945). Only a hint; it does not block.
 */
export function inPlayWarnings(game: string): string[] {
  const src = join(game, 'src');
  if (!existsSync(join(game, 'gm.manifest.json')) || !existsSync(src) || says(src)) return [];
  return [
    'the game never says whether the player is in play, so a player who comes back always starts at its title; call `host.setInPlay(true)` when a game begins and `host.setInPlay(false)` on the title and menus (`love.ogm.inPlay` in LÖVE)',
  ];
}
