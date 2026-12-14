import { schema, type Db } from '@ogm/db';
import { eq } from 'drizzle-orm';

/** Validate all targets before writing so a mistyped ID cannot partially update production. */
export function setCreatorNames(db: Db, ownerId: string, restoreBoundId: string, lokiId: string): void {
  if (!ownerId || !restoreBoundId || !lokiId || restoreBoundId === lokiId) throw new Error('invalid IDs');
  db.transaction((tx) => {
    const owner = tx.select({ id: schema.user.id }).from(schema.user).where(eq(schema.user.id, ownerId)).get();
    const restore = tx
      .select({ title: schema.games.title })
      .from(schema.games)
      .where(eq(schema.games.id, restoreBoundId))
      .get();
    const loki = tx.select({ title: schema.games.title }).from(schema.games).where(eq(schema.games.id, lokiId)).get();
    if (
      !owner ||
      !restore ||
      !loki ||
      !/^restore\s*bound$/i.test(restore.title) ||
      !/^house of loki$/i.test(loki.title)
    ) {
      throw new Error('account or game IDs do not match the expected records');
    }
    tx.update(schema.user)
      .set({ name: 'Uncle Kevin', nameSetupRequired: false, updatedAt: new Date() })
      .where(eq(schema.user.id, ownerId))
      .run();
    tx.update(schema.games).set({ creatorName: 'Finn' }).where(eq(schema.games.id, restoreBoundId)).run();
    tx.update(schema.games).set({ creatorName: 'Uncle Adam' }).where(eq(schema.games.id, lokiId)).run();
  });
}
