import { schema, type Db } from '@ogm/db';
import { and, eq } from 'drizzle-orm';

import { isGameProvisioning, type GameRow } from '../games/games.js';
import { daemonRowForGame } from '../jobs/daemons.js';

/** The game's registered checkout may still use a retired slug after a rename. */
export function sceneCheckout(db: Db, game: GameRow) {
  if (!game.slug || game.githubPath == null) return undefined;
  const daemon = daemonRowForGame(db, game.id);
  return daemon ? { checkout: daemon.checkoutPath, path: game.githubPath } : undefined;
}

/** A New Game whose creation failed has no repository, so it has no checkout or scenery yet (#3499). */
export function creationFailed(game: GameRow): boolean {
  return game.repoUrl === null && !isGameProvisioning(game.id);
}

/** Forked files retain their source identity; renamed games retain their retired slugs. */
export function sceneGameSlugs(db: Db, game: GameRow): Set<string> {
  const slugs = new Set<string>();
  const visited = new Set<string>();
  let current: GameRow | undefined = game;
  while (current && !visited.has(current.id)) {
    visited.add(current.id);
    if (current.slug) slugs.add(current.slug);
    for (const alias of db
      .select({ slug: schema.gameSlugs.slug })
      .from(schema.gameSlugs)
      .where(eq(schema.gameSlugs.gameId, current.id))
      .all())
      slugs.add(alias.slug);
    if (!current.forkedFromGameId || !current.forkedFromReleaseId) break;
    const parentId: string = current.forkedFromGameId;
    const release = db
      .select({ id: schema.releases.id })
      .from(schema.releases)
      .where(and(eq(schema.releases.id, current.forkedFromReleaseId), eq(schema.releases.gameId, parentId)))
      .get();
    if (!release) break;
    current = db.select().from(schema.games).where(eq(schema.games.id, parentId)).get();
  }
  return slugs;
}
