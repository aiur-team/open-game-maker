import { schema, type Db } from '@ogm/db';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';

import { HttpError } from '../app/errors.js';
import { prepared } from '../app/prepared.js';
import type { AppDeps } from '../app/types.js';
import type { GameRow } from '../games/games.js';
import { draftTurnPending } from '../new-game/draft-turns.js';
import { gameDrafts, type GameDraft } from '../new-game/drafts.js';

/*
 * New Game creation, in order: the game row (title and chosen art) with the agreed draft attached, its folder in the
 * instance repository, the draft marked complete, then the `new_game` job that files the build ticket. Each step is
 * read back from the database, so creation can continue from the first unfinished one.
 */
export type CreationStep = 'provision' | 'complete' | 'admit';

// Games whose creation runs in this process right now (retries and their pauses included), counted per caller.
const creating = new Map<string, number>();

export function markCreating(gameId: string): () => void {
  creating.set(gameId, (creating.get(gameId) ?? 0) + 1);
  return () => {
    const left = (creating.get(gameId) ?? 1) - 1;
    if (left === 0) creating.delete(gameId);
    else creating.set(gameId, left);
  };
}

export function isMarkedCreating(gameId: string): boolean {
  return creating.has(gameId);
}

// The wizard saves the asset picks and files the build right after the repository step; until this passes, a game
// with only those steps left is still being finished by its creator's open wizard, not stopped.
export const WIZARD_FINISH_MS = 3 * 60 * 1000;

export function wizardStillFinishing(game: GameRow, now = Date.now()): boolean {
  return now - Date.parse(game.createdAt) < WIZARD_FINISH_MS;
}

const draftQuery = prepared((db: Db) =>
  db
    .select()
    .from(schema.gameDrafts)
    .where(eq(schema.gameDrafts.gameId, sql.placeholder('gameId')))
    .orderBy(desc(schema.gameDrafts.updatedAt))
    .prepare(),
);

export function attachedDraft(db: Db, gameId: string): GameDraft | undefined {
  return draftQuery(db).get({ gameId });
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

/** The game a Finish already created for this draft, so a retried Finish whose response was lost reuses it. */
export function draftGame(deps: AppDeps, draftId: string, ownerId: string, revision?: number): GameRow | undefined {
  const { db } = deps;
  const draft = gameDrafts.get(db, draftId);
  if (!draft || draft.creatorId !== ownerId) throw new HttpError(404, 'draft_not_found');
  if (revision !== undefined && draft.revision !== revision) throw new HttpError(409, 'draft_not_ready');
  if (!draft.gameId) {
    if (draft.status !== 'agreed' || draftTurnPending(deps, draft)) throw new HttpError(409, 'draft_not_ready');
    return undefined;
  }
  return db.select().from(schema.games).where(eq(schema.games.id, draft.gameId)).get();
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
