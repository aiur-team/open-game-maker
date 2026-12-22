import { schema, type Db } from '@ogm/db';
import { and, eq } from 'drizzle-orm';

// Main exists for every game, including games without a branch row yet. Other branches must belong to the game.
export function conversationBranch(db: Db, gameId: string, branch: string): string | null {
  if (branch === 'main') return branch;
  const row = db
    .select({ name: schema.branches.name })
    .from(schema.branches)
    .where(and(eq(schema.branches.gameId, gameId), eq(schema.branches.id, branch)))
    .get();
  return row ? (row.name === 'main' ? 'main' : branch) : null;
}

/** Voice opens where text can: a finished task keeps its chat after its version is deleted. Each turn is checked again. */
export function hasConversationBranch(db: Db, gameId: string, branch: string): boolean {
  if (conversationBranch(db, gameId, branch) !== null) return true;
  const { jobs } = schema;
  const task = db
    .select({ id: jobs.id })
    .from(jobs)
    .where(and(eq(jobs.gameId, gameId), eq(jobs.branchId, branch)))
    .get();
  return task !== undefined;
}
