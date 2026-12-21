import { schema, type Db } from '@ogm/db';
import { desc, eq } from 'drizzle-orm';

import type { GameRow } from './games.js';

/**
 * The look the creator picked in New Game, for a game with no repository yet. Its editor shows that look's pack still
 * blurred behind the logo, as the wizard did, until the game has art of its own (Kevin, 2026-12-20, #3499).
 */
export function creationLook(db: Db, game: GameRow): { creationLook?: string } {
  if (game.repoUrl !== null) return {};
  const draft = db
    .select({ choices: schema.gameDrafts.choices })
    .from(schema.gameDrafts)
    .where(eq(schema.gameDrafts.gameId, game.id))
    .orderBy(desc(schema.gameDrafts.updatedAt))
    .get();
  if (!draft) return {};
  try {
    const family: unknown = (JSON.parse(draft.choices) as { family?: unknown }).family;
    return typeof family === 'string' && family !== 'any' ? { creationLook: family } : {};
  } catch {
    return {};
  }
}
