import { eq } from 'drizzle-orm';
import { schema, type Db } from '@ogm/db';

import { HttpError } from '../app/errors.js';
import { userHasOwnerRights } from '../games/review-admin.js';

/** The ids a message box puts in lines of their own for what is attached, and the games' files named anywhere else. */
function namedIds(message: string): string[] {
  const inWords = message.match(/(?<![A-Za-z0-9])t3:[A-Za-z0-9][A-Za-z0-9_-]*\//gu) ?? [];
  const attached = [...message.matchAll(/^Asset IDs: (\[.*\])\r?$/gmu)].flatMap(([, list]) => {
    try {
      const ids: unknown = JSON.parse(list!);
      return Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : [];
    } catch {
      // Someone wrote such a line themselves.
      return [];
    }
  });
  return [...inWords, ...attached];
}

/**
 * The shared catalogue is open to everybody who is signed in. A game's own file (`t3:<game>/…`) is not: it goes into a
 * message only from the game the message is about, or from another game its sender has the owner's rights to.
 */
export function requireUsableAssets(db: Db, message: string, sender: { gameId: string; userId: string }): void {
  for (const id of namedIds(message)) {
    const slug = /^t3:([^/]+)\//u.exec(id)?.[1];
    if (!slug) continue;
    const games = db
      .select({ id: schema.games.id, ownerId: schema.games.ownerId })
      .from(schema.games)
      .where(eq(schema.games.slug, slug))
      .all();
    if (games.length && !games.some((game) => game.id === sender.gameId || userHasOwnerRights(db, game, sender.userId)))
      throw new HttpError(422, 'asset_not_allowed');
  }
}
