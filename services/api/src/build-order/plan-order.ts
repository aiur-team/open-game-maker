import { schema, type Db } from '@ogm/db';
import { eq } from 'drizzle-orm';

import { HttpError } from '../app/errors.js';
import type { GameRow } from '../games/games.js';

/*
 * The order the maker gave the steps of a plan (#4852), by issue number. It only says how the steps are listed: what is
 * worked on next does not read it.
 */
const key = ({ id, githubOwner, githubRepo }: GameRow) =>
  `build-order:steps:${id}:${githubOwner}/${githubRepo}`.toLowerCase();

/** The steps as the maker put them; one that was never moved past, such as a later one, goes to the end. */
export function inMakersOrder(db: Db, game: GameRow, issues: readonly number[]): number[] {
  const row = db
    .select()
    .from(schema.appMeta)
    .where(eq(schema.appMeta.key, key(game)))
    .get();
  const kept = row ? (JSON.parse(row.value) as number[]).filter((issue) => issues.includes(issue)) : [];
  return [...kept, ...issues.filter((issue) => !kept.includes(issue))];
}

/** Puts a step right before another one, or last. Answers with the new order. */
export function moveStep(
  db: Db,
  game: GameRow,
  stepsOf: (db: Db, game: GameRow) => number[],
  { step, before }: { step: number; before: number | null },
): number[] {
  return db.transaction((tx) => {
    const now = inMakersOrder(tx, game, stepsOf(tx, game));
    if (!now.includes(step) || (before !== null && !now.includes(before))) throw new HttpError(404, 'step_not_found');
    if (step === before) return now;
    const next = now.filter((issue) => issue !== step);
    next.splice(before === null ? next.length : next.indexOf(before), 0, step);
    const value = JSON.stringify(next);
    tx.insert(schema.appMeta)
      .values({ key: key(game), value })
      .onConflictDoUpdate({ target: schema.appMeta.key, set: { value } })
      .run();
    return next;
  });
}
