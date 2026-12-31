import { schema, type Db } from '@ogm/db';
import { sha256Canonical } from '@ogm/design-log';
import { eq } from 'drizzle-orm';

export const itemOf = ({ kind, id }: { kind: string; id: string }) => `${kind}/${id}`;

/** What stands for each scene, preset and fight as it is saved here now. */
export function savedStates(db: Db, gameId: string): Map<string, string> {
  const { editorSaved, sceneHeads, sceneSettings } = schema;
  const states = new Map<string, string>();
  const add = (item: string, state: unknown) => states.set(item, sha256Canonical([states.get(item) ?? null, state]));
  for (const { kind, id, ...row } of db.select().from(editorSaved).where(eq(editorSaved.gameId, gameId)).all())
    add(itemOf({ kind, id }), row);
  for (const { scene, rev, doc } of db.select().from(sceneHeads).where(eq(sceneHeads.gameId, gameId)).all())
    add(itemOf({ kind: 'scene', id: scene }), [rev, doc]);
  const settings = db.select().from(sceneSettings).where(eq(sceneSettings.gameId, gameId)).all();
  for (const { scene, name, fields, inPool, deletedAt } of settings)
    add(itemOf({ kind: 'scene', id: scene }), { name, fields, inPool, deletedAt });
  return states;
}
