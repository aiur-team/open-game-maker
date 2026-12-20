import { schema, type Db } from '@ogm/db';
import { and, desc, eq, isNull } from 'drizzle-orm';

import { HttpError } from '../app/errors.js';
import type { GameRow } from '../games/games.js';
import { gameDrafts, type GameDraft } from '../new-game/drafts.js';

/*
 * New Game creation, in order: the game row (title and chosen art) with the agreed draft attached, its folder in the
 * instance repository, the draft marked complete, then the `new_game` job that files the build ticket. Each step is
 * read back from the database, so creation can continue from the first unfinished one.
 */
export type CreationStep = 'provision' | 'complete' | 'admit';

// Games whose creation is being resumed in this process; `games.ts` reads it for `creationStatus`.
export const resumingGames = new Set<string>();

export function attachedDraft(db: Db, gameId: string): GameDraft | undefined {
  return db
    .select()
    .from(schema.gameDrafts)
    .where(eq(schema.gameDrafts.gameId, gameId))
    .orderBy(desc(schema.gameDrafts.updatedAt))
    .get();
}

export function hasNewGameJob(db: Db, gameId: string): boolean {
  return (
    db
      .select({ id: schema.jobs.id })
      .from(schema.jobs)
      .where(and(eq(schema.jobs.gameId, gameId), eq(schema.jobs.kind, 'new_game')))
      .get() !== undefined
  );
}

/** The first unfinished step, or null for a created game (or one made outside New Game, which has no draft). */
export function pendingCreationStep(db: Db, game: GameRow): CreationStep | null {
  if (game.repoUrl === null) return 'provision';
  const draft = attachedDraft(db, game.id);
  if (!draft?.scope || hasNewGameJob(db, game.id)) return null;
  return draft.status === 'agreed' ? 'complete' : 'admit';
}

/*
 * Finish attaches the agreed draft as the game row is written, so a creation that stops at any later step still knows
 * its answers. Attaching the same draft to the same game again is a no-op.
 */
export function attachDraftAtCreate(db: Db, draftId: string, ownerId: string, gameId: string): void {
  const draft = gameDrafts.get(db, draftId);
  if (!draft || draft.creatorId !== ownerId) throw new HttpError(404, 'draft_not_found');
  if (draft.gameId === gameId) return;
  if (draft.status !== 'agreed' || !gameDrafts.attachGame(db, draft.id, gameId))
    throw new HttpError(409, 'draft_not_ready');
}

/** A ticketless draft's talk step ends at Finish, so its budget reservation is released once a game holds it. */
export function settleDraftReservation(db: Db, draft: Pick<GameDraft, 'id' | 'ticketRepo'>): void {
  if (draft.ticketRepo !== null) return;
  db.update(schema.draftBudget)
    .set({ settledAt: new Date().toISOString() })
    .where(and(eq(schema.draftBudget.draftId, draft.id), isNull(schema.draftBudget.settledAt)))
    .run();
}
