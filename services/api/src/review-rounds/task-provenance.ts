import { eq } from 'drizzle-orm';
import { schema, type Db } from '@ogm/db';
import { daemonRowForGame } from '../jobs/daemons.js';

type Kind = 'round' | 'preview';
const keyFor = (gameId: string, kind: Kind, itemId: string) => `review:task-source:${gameId}:${kind}:${itemId}`;

export function insertRoundWithSource(db: Db, round: typeof schema.reviewRounds.$inferInsert): void {
  db.insert(schema.reviewRounds).values(round).run();
  recordTaskSource(db, round.gameId, 'round', round.id, round.ticket);
}

export function postRound(db: Db, round: typeof schema.reviewRounds.$inferInsert): void {
  db.transaction((tx) => insertRoundWithSource(tx, round));
}

// Record the repository at creation, before a later game rebind can change its meaning.
export function recordTaskSource(db: Db, gameId: string, kind: Kind, itemId: string, ticket: string, repo?: string) {
  if (!repo) {
    const game = db.select().from(schema.games).where(eq(schema.games.id, gameId)).get();
    if (!game?.githubOwner || !game.githubRepo) return;
    repo = `${game.githubOwner}/${game.githubRepo}`;
  }
  const daemon = daemonRowForGame(db, gameId, repo);
  db.insert(schema.appMeta)
    .values({
      key: keyFor(gameId, kind, itemId),
      value: JSON.stringify({ repo: repo.toLowerCase(), ticket, ...(daemon ? { daemon: daemon.slug } : {}) }),
    })
    .onConflictDoNothing()
    .run();
}

export function readTaskSource(
  db: Db,
  gameId: string,
  kind: Kind,
  itemId: string,
): { repo: string; ticket: string; daemon?: string } | null {
  const row = db
    .select()
    .from(schema.appMeta)
    .where(eq(schema.appMeta.key, keyFor(gameId, kind, itemId)))
    .get();
  try {
    const value: unknown = JSON.parse(row?.value ?? 'null');
    if (
      value &&
      typeof value === 'object' &&
      'repo' in value &&
      'ticket' in value &&
      typeof value.repo === 'string' &&
      typeof value.ticket === 'string'
    )
      return {
        repo: value.repo.toLowerCase(),
        ticket: value.ticket,
        ...('daemon' in value && typeof value.daemon === 'string' && value.daemon ? { daemon: value.daemon } : {}),
      };
  } catch {
    /* A malformed source cannot establish provenance. */
  }
  return null;
}

export function setLatestPreview(db: Db, gameId: string, ticket: string, buildId: string) {
  db.insert(schema.appMeta)
    .values({ key: `review:latest-preview:${gameId}:${ticket}`, value: buildId })
    .onConflictDoUpdate({ target: schema.appMeta.key, set: { value: buildId } })
    .run();
}
