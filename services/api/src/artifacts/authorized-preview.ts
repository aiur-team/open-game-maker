import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { schema } from '@ogm/db';
import { isComplete, isServableId } from '@ogm/games-host/layout';
import type { Principal } from '@ogm/contracts';
import type { AppDeps } from '../app/types.js';
import { canAccessDraft, canPlayPreview } from './grants.js';
import { isReviewAdmin } from '../games/review-admin.js';
import { currentPreview, previewDirectory, type Preview } from '../previews/store.js';
import { liveRoundOfBuild } from '../review-rounds/round-build.js';
import { roundForBuild } from '../review-rounds/store.js';

/** Resolve stable preview identifiers without exposing the preview's bearer access ID. */
export async function authorizedPreview(
  deps: AppDeps,
  principal: Principal,
  gameId: string,
  ticket: string,
  buildId: string,
): Promise<boolean> {
  if (
    principal.kind !== 'user' ||
    (principal.platformRole === 'qa' && principal.capability === 'player') ||
    !isServableId(gameId) ||
    !/^[1-9]\d{0,15}$/u.test(ticket) ||
    !/^preview-[0-9a-f-]{36}$/u.test(buildId)
  )
    return false;
  const game = deps.db.select().from(schema.games).where(eq(schema.games.id, gameId)).get();
  if (!game || !canPlayPreview(deps, game, principal)) return false;
  const directory = join(deps.config.gamesRoot, '.previews', gameId);
  const read = async (file: string): Promise<Preview | null> => {
    try {
      const raw = await readFile(file, 'utf8');
      if (raw.length > 32_768) return null;
      return JSON.parse(raw) as Preview;
    } catch {
      return null;
    }
  };
  const current = await read(join(directory, `${ticket}.json`));
  const row = current?.buildId === buildId ? current : await read(join(directory, '.history', `${buildId}.json`));
  if (!row || row.gameId !== gameId || row.ticket !== ticket || row.buildId !== buildId) return false;
  if (!(await isComplete(previewDirectory(deps, gameId, buildId)))) return false;
  // QA and players may open only previews that remain on the open review list.
  if (principal.platformRole === 'qa' || !(canAccessDraft(deps, game, principal) || isReviewAdmin(deps, principal))) {
    if (
      row.answered ||
      deps.db.select().from(schema.previewDismissals).where(eq(schema.previewDismissals.buildId, buildId)).get()
    )
      return false;
    const round = roundForBuild(deps.db, gameId, ticket, buildId) ?? liveRoundOfBuild(deps.db, gameId, ticket, buildId);
    if (!round) return row === current && currentPreview(deps, row);
    if (round.track === 'prototype-publish' || round.verdict) return false;
    if (deps.db.select().from(schema.reviewDismissals).where(eq(schema.reviewDismissals.roundId, round.id)).get())
      return false;
    if (deps.db.select().from(schema.olderReviewFeedback).where(eq(schema.olderReviewFeedback.roundId, round.id)).get())
      return false;
  }
  return true;
}
