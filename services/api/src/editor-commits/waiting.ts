import { randomUUID } from 'node:crypto';

import { schema, type Db } from '@ogm/db';

const { uncommittedSaves } = schema;

export type WaitingSave = typeof uncommittedSaves.$inferSelect;

/** Call in the transaction of the save, so that none is missing in the game's repository later. */
export function awaitCommit(db: Pick<Db, 'insert'>, gameId: string, kind: WaitingSave['kind'], id: string): void {
  const save = randomUUID();
  const savedAt = new Date().toISOString();
  db.insert(uncommittedSaves)
    .values({ gameId, kind, id, save, since: savedAt, savedAt })
    .onConflictDoUpdate({
      target: [uncommittedSaves.gameId, uncommittedSaves.kind, uncommittedSaves.id],
      set: { save, savedAt },
    })
    .run();
}
