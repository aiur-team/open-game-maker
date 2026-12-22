import { schema, type Db } from '@ogm/db';
import { desc, eq } from 'drizzle-orm';

import type { GameRow } from './games.js';

/**
 * The look the creator picked in New Game. Until the game has art of its own, the app shows that look's pack still
 * blurred behind its logo or name, as the wizard did (Kevin, 2026-12-20, #3499, and 2026-12-22, #3834).
 */
export function creationLook(db: Db, game: GameRow): { creationLook?: string } {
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
