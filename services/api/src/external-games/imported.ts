import { existsSync } from 'node:fs';
import { join } from 'node:path';

import type { Db } from '@ogm/db';

import type { GameRow } from '../games/games.js';
import { sceneCheckout } from '../scenes/identity.js';
import { recordedSource } from './source.js';

/** The library's Imported tag: a recorded import run, or a game folder holding an import recipe (no git call per listed game). */
export function isImportedGame(db: Db, game: GameRow): boolean {
  if (recordedSource(db, game)) return true;
  const checkout = sceneCheckout(db, game);
  return checkout !== undefined && existsSync(join(checkout.checkout, checkout.path, 'ogm.import-recipe.json'));
}
