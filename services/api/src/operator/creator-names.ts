import { schema, type Db } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { z } from 'zod';

const Names = z.record(z.string().min(1), z.string().trim().min(1).max(80)).default({});
/** What an instance calls its people: an account's own name, and the creator that one game names instead. */
const CreatorNames = z.strictObject({ accounts: Names, games: Names });
export type CreatorNames = z.infer<typeof CreatorNames>;

/** Reads `OGM_CREATOR_NAMES`. Its value never reaches an error, because it holds people's names. */
export function readCreatorNames(setting: string | undefined): CreatorNames {
  if (!setting) return { accounts: {}, games: {} };
  let value: unknown;
  try {
    value = JSON.parse(setting);
  } catch {
    throw new Error('OGM_CREATOR_NAMES is not JSON');
  }
  const names = CreatorNames.safeParse(value);
  if (!names.success)
    throw new Error('OGM_CREATOR_NAMES needs {"accounts":{"<id>":"<name>"},"games":{"<id>":"<name>"}}');
  return names.data;
}

/**
 * Writes all names or none, so that a mistyped ID changes nothing. Returns how many it wrote. An error says which
 * entry is wrong and not what it holds, which may be a name in the wrong place.
 */
export function setCreatorNames(db: Db, { accounts, games }: CreatorNames): number {
  return db.transaction((tx) => {
    let written = 0;
    for (const [id, name] of Object.entries(accounts)) {
      const set = { name, nameSetupRequired: false, updatedAt: new Date() };
      const { changes } = tx.update(schema.user).set(set).where(eq(schema.user.id, id)).run();
      if (!changes) throw new Error(`no account has the ID of entry ${written + 1}`);
      written += 1;
    }
    for (const [id, creatorName] of Object.entries(games)) {
      if (!tx.update(schema.games).set({ creatorName }).where(eq(schema.games.id, id)).run().changes)
        throw new Error(`no game has the ID of entry ${written + 1}`);
      written += 1;
    }
    return written;
  });
}
