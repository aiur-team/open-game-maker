import { existsSync } from 'node:fs';
import { join } from 'node:path';

import type { Db } from '@ogm/db';

import { importedFrom } from '../game-imports/origin.js';
import type { GameRow } from '../games/games.js';
import { sceneCheckout } from '../scenes/identity.js';
import { recordedSource } from './source.js';

/** The library's Imported tag: a recorded import run, an import by name, or a folder with an import recipe (no git call per listed game). */
export function isImportedGame(db: Db, game: GameRow): boolean {
  if (recordedSource(db, game) || importedFrom(db, game.id) !== undefined) return true;
  const checkout = sceneCheckout(db, game);
  return checkout !== undefined && existsSync(join(checkout.checkout, checkout.path, 'ogm.import-recipe.json'));
}
