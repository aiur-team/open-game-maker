import type { ReplacedSave } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { isAgent, restoredScene, sceneAt } from '@ogm/design-log';
import { and, eq, gt, isNotNull, isNull, sql } from 'drizzle-orm';

import type { WaitingSave } from '../editor-commits/waiting.js';
import { creatorAuthor, readScene, writeScene, type SceneStore } from '../scenes/store.js';
import { itemOf, savedStates } from './saved-states.js';

type Maker = { displayName: string };
type Settings = typeof schema.sceneSettings.$inferSelect;
type Item = Pick<ReplacedSave, 'kind' | 'id' | 'name'>;
const { editorSaved, mergePlans, sceneHeads, sceneRevisions, sceneSettings, uncommittedSaves } = schema;

const namedKey = (gameId: string, kind: 'preset' | 'fight', id: string) =>
  and(eq(editorSaved.gameId, gameId), eq(editorSaved.kind, kind), eq(editorSaved.id, id));
const waitingKey = (gameId: string, kind: ReplacedSave['kind'], id: string) =>
  and(eq(uncommittedSaves.gameId, gameId), eq(uncommittedSaves.kind, kind), eq(uncommittedSaves.id, id));
const settingsKey = (gameId: string, scene: string) =>
  and(eq(sceneSettings.gameId, gameId), eq(sceneSettings.scene, scene));

/** Notes what the editor has of these. Call the result once they were replaced. */
export function noteReplaced(db: Db, gameId: string, items: readonly Item[]): () => ReplacedSave[] {
  const before = items.map(({ kind, id, name }) => {
    const waits = db
      .select()
      .from(uncommittedSaves)
      .where(waitingKey(gameId, kind, id))
      .get();
    const item = { kind, id, name, ...(waits ? { waited: true as const } : {}) };
    if (kind !== 'scene') {
      const row = db
        .select()
        .from(editorSaved)
        .where(namedKey(gameId, kind, id))
        .get();
      return { ...item, row: row ?? null };
    }
    const rev = readScene(db, gameId, id)?.head.rev;
    const row = db.select().from(sceneSettings).where(settingsKey(gameId, id)).get() ?? null;
    return { ...item, ...(rev ? { rev } : {}), row };
  });
  return () => {
    const states = savedStates(db, gameId);
    return before.map((each) => ({ ...each, after: states.get(itemOf(each)) ?? '' }));
  };
}

/**
 * Those that wait until git has the offer, or until its merge was undone: their files come with the offer, and Main must
 * not hold a part of one that is taken back.
 */
export function heldSaves(db: Db, gameId: string): (save: Pick<WaitingSave, 'kind' | 'id'>) => boolean {
  const plans = db
    .select({ undo: sql<string>`${mergePlans.planJson} ->> '$.carries.undo'` })
    .from(mergePlans)
    .where(
      and(
        eq(mergePlans.gameId, gameId),
        ...[isNotNull(mergePlans.landedTxId), isNull(mergePlans.rolledBackTxId)],
        isNull(sql`${mergePlans.planJson} ->> '$.carries.onMain'`),
        isNotNull(sql`${mergePlans.planJson} ->> '$.carries.undo'`),
      ),
    )
    .all();
  const held = new Set(plans.flatMap(({ undo }) => (JSON.parse(undo) as ReplacedSave[]).map(itemOf)));
  return (save) => held.has(itemOf(save));
}

/**
 * Gives the editor back what it had before the merge, in the transaction that undoes it. What somebody changed since
 * stays as it is now. The names of those, and of the scenes that an agent had changed since their creator did.
 */
export function restoreReplaced(
  db: Db,
  gameId: string,
  replaced: readonly ReplacedSave[],
  { by, now }: { by: Maker; now: Date },
): string[] {
  const states = savedStates(db, gameId);
  const changed = (each: ReplacedSave) => states.get(itemOf(each)) !== each.after;
  const named: ReplacedSave[] = [];
  for (const each of replaced) {
    if (changed(each)) named.push(each);
    else if (each.kind !== 'scene') restoreNamed(db, gameId, each as ReplacedSave & { kind: 'preset' | 'fight' });
    else if (!restoreScene(db, gameId, each, { by, now })) named.push(each);
  }
  return named.map(({ name, id }) => name || id);
}

/** It is what git has again, because git never got the offer's. */
function asInGit(db: Db, gameId: string, { kind, id, waited }: ReplacedSave): void {
  if (!waited)
    db.delete(uncommittedSaves)
      .where(waitingKey(gameId, kind, id))
      .run();
}

function restoreNamed(db: Db, gameId: string, each: ReplacedSave & { kind: 'preset' | 'fight' }): void {
  const key = namedKey(gameId, each.kind, each.id);
  const row = each.row as typeof editorSaved.$inferSelect | null;
  if (row) db.update(editorSaved).set(row).where(key).run();
  else db.delete(editorSaved).where(key).run();
  asInGit(db, gameId, each);
}

/** False when an agent's draft on top of the creator's scene is only in the scene's history now. */
function restoreScene(db: Db, gameId: string, each: ReplacedSave, { by, now }: { by: Maker; now: Date }): boolean {
  const { id: scene, rev = 0 } = each;
  const settings = each.row as Settings | null;
  db.delete(sceneSettings).where(settingsKey(gameId, scene)).run();
  if (settings) db.insert(sceneSettings).values(settings).run();
  const store = readScene(db, gameId, scene);
  if (!store || store.head.rev === rev) {
    asInGit(db, gameId, each);
    return true;
  }
  /* What a creator goes back to counts as the creator's, and an agent's draft comes to Main only with its pull request. */
  const own = store.log.filter((revision) => revision.rev <= rev && !isAgent(revision.author)).at(-1)?.rev;
  if (own) goBack(db, gameId, store, { rev: own, by, now, settings });
  else cutAfter(db, gameId, store, rev);
  asInGit(db, gameId, each);
  return !own || own === rev;
}

/**
 * For a scene that no creator had saved: any later revision of a creator would go to Main. The next revisions take the
 * numbers again, so an agent that pulled one of these has to pull again before it pushes.
 */
function cutAfter(db: Db, gameId: string, { head, log }: SceneStore, rev: number): void {
  const { scene } = head.doc;
  const key = and(eq(sceneHeads.gameId, gameId), eq(sceneHeads.scene, scene));
  db.delete(sceneRevisions)
    .where(and(eq(sceneRevisions.gameId, gameId), eq(sceneRevisions.scene, scene), gt(sceneRevisions.rev, rev)))
    .run();
  if (rev === 0) db.delete(sceneHeads).where(key).run();
  else
    db.update(sceneHeads)
      .set({ rev, doc: JSON.stringify(sceneAt(head, log, rev)) })
      .where(key)
      .run();
}

function goBack(
  db: Db,
  gameId: string,
  { head, log }: SceneStore,
  { rev, by, now, settings }: { rev: number; by: Maker; now: Date; settings: Settings | null },
): void {
  const { scene } = head.doc;
  const doc = restoredScene(head, log, rev);
  const back = { doc, baseRev: head.rev, author: creatorAuthor(by.displayName), source: 'editor' as const };
  const written = writeScene(db, gameId, { ...back, label: `Back to revision ${rev}`, now });
  /* The game accepted exactly this scene before. */
  if (written.ok && settings?.checkedRev === rev)
    db.update(sceneSettings).set({ checkedRev: written.head.rev }).where(settingsKey(gameId, scene)).run();
}
