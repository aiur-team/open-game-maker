import { schema } from '@ogm/db';
import { and, eq, ne } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';

// The game's listing state and the branch a finished build landed on, read fresh because both can change meanwhile.
export function buildListing(deps: AppDeps, gameId: string, branchId: string) {
  const game = deps.db
    .select({ visibility: schema.games.visibility, releaseState: schema.games.releaseState })
    .from(schema.games)
    .where(eq(schema.games.id, gameId))
    .get();
  const branch = deps.db
    .select({ name: schema.branches.name })
    .from(schema.branches)
    .where(eq(schema.branches.id, branchId))
    .get();
  return { game, branch };
}

// The games list shows the record's title: a tested main build carries the game's own name from its manifest. The
// slug stays, so links and `gm publish <slug>` keep working (a renamed Blobs stayed "Blobs" for days, 2026-12-23).
export function carryManifestTitle(deps: AppDeps, gameId: string, title: string): void {
  deps.db
    .update(schema.games)
    .set({ title })
    .where(and(eq(schema.games.id, gameId), ne(schema.games.title, title)))
    .run();
}
