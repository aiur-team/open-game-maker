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
