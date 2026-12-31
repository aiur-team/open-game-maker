import type { SceneFields, SceneSettingsFile } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { canonical } from '@ogm/design-log';
import { and, eq } from 'drizzle-orm';

import { awaitCommit } from '../editor-commits/waiting.js';
import type { SceneSummary } from '../scenery/source.js';

type Conn = Pick<Db, 'select' | 'insert'>;
type Row = typeof schema.sceneSettings.$inferSelect;

/** What the creator decided about a scene, beside its document (#3020). */
export type SceneSettings = {
  /** Empty until the creator names a new scene; absent for one that goes by its id. */
  name?: string;
  /** Values for the fields the game declares, by field id. */
  fields: SceneFields;
  /** The creator wants it in the game's random pool. */
  inPool: boolean;
  /** The revision the game's own check last saw with these fields. */
  checkedRev?: number;
  /** Why that check refused it. It stays a draft until a later check accepts it. */
  refused?: string;
  deleted: boolean;
  /** They came with the game's files, and nobody has decided anything here yet. */
  inherited?: boolean;
};

/** A scene from before these settings plays in the creator's own runs, as it always did. */
const undecided = (): SceneSettings => ({ fields: {}, inPool: true, deleted: false });

function fromRow(row: Row): SceneSettings {
  return {
    ...(row.name === null ? {} : { name: row.name }),
    fields: JSON.parse(row.fields) as SceneFields,
    inPool: row.inPool,
    ...(row.checkedRev === null ? {} : { checkedRev: row.checkedRev }),
    ...(row.refused === null ? {} : { refused: row.refused }),
    deleted: row.deletedAt !== null,
    ...(row.inherited ? { inherited: true } : {}),
  };
}

/** Whether the scene plays in the creator's own runs. */
export function inOwnPool({ inPool, refused, deleted }: SceneSettings): boolean {
  return inPool && refused === undefined && !deleted;
}

/** Whether a published build may hold revision `rev`: the creator wants it in and the game accepted exactly that. */
export function mayPublish(settings: SceneSettings, rev: number): boolean {
  return inOwnPool(settings) && settings.checkedRev === rev;
}

/** A scene's values as a pool entry carries them: a scene without any has no `fields`. */
export function sentFields(fields: SceneFields): { fields?: SceneFields } {
  return Object.keys(fields).length > 0 ? { fields } : {};
}

const inherited = (settings: SceneSettingsFile): SceneSettings => ({ ...settings, deleted: false, inherited: true });

/** Starts a scene that only the repository had with the settings its files came with. */
export function inheritSettings(db: Conn, gameId: string, scene: string, settings: SceneSettingsFile): void {
  if (!savedSceneSettings(db, gameId, scene)) save(db, gameId, scene, inherited(settings));
}

/** An agent's new scene waits, like a creator's own, until a creator puts it in the pool. */
export function startAsDraft(db: Conn, gameId: string, scene: string): void {
  if (!savedSceneSettings(db, gameId, scene)) save(db, gameId, scene, { fields: {}, inPool: false, deleted: false });
}

/**
 * Reads the settings of all the game's scenes at once, for looking up one after another. A scene that only the
 * repository has yet goes by the settings that `committed` found there.
 */
export function allSceneSettings(
  db: Conn,
  gameId: string,
): (scene: string, committed?: SceneSettingsFile) => SceneSettings {
  const rows = db.select().from(schema.sceneSettings).where(eq(schema.sceneSettings.gameId, gameId)).all();
  const decided = new Map(rows.map((row) => [row.scene, fromRow(row)]));
  return (scene, committed) => decided.get(scene) ?? (committed ? inherited(committed) : undecided());
}

/** Undefined for a scene nobody has decided about. */
export function savedSceneSettings(db: Conn, gameId: string, scene: string): SceneSettings | undefined {
  const row = db
    .select()
    .from(schema.sceneSettings)
    .where(and(eq(schema.sceneSettings.gameId, gameId), eq(schema.sceneSettings.scene, scene)))
    .get();
  return row && fromRow(row);
}

export const sceneSettings = (db: Conn, gameId: string, scene: string): SceneSettings =>
  savedSceneSettings(db, gameId, scene) ?? undecided();

function save(db: Conn, gameId: string, scene: string, settings: SceneSettings): SceneSettings {
  const row = {
    name: settings.name ?? null,
    fields: JSON.stringify(settings.fields),
    inPool: settings.inPool,
    checkedRev: settings.checkedRev ?? null,
    refused: settings.refused ?? null,
    deletedAt: settings.deleted ? new Date().toISOString() : null,
    inherited: settings.inherited ?? false,
  };
  db.insert(schema.sceneSettings)
    .values({ gameId, scene, ...row })
    .onConflictDoUpdate({ target: [schema.sceneSettings.gameId, schema.sceneSettings.scene], set: row })
    .run();
  return settings;
}

export type SceneDecision = Partial<Pick<SceneSettings, 'name' | 'fields' | 'inPool' | 'deleted'>>;

/** The settings a creator started from. */
export type SeenSettings = Pick<SceneSettings, 'name' | 'fields' | 'inPool'>;

export class SceneSettingsChangedError extends Error {}

/** Another creator's value stays where this one changed nothing, and is never replaced unseen. */
function merged(before: SceneSettings, decision: SceneDecision, seen: SeenSettings): SceneDecision {
  const same = (left: unknown, right: unknown) => canonical(left ?? null) === canonical(right ?? null);
  const pick = <Value>(mine: Value, was: Value, now: Value): Value => {
    /* Nobody has saved a value: what the creator saw was the game's own. */
    if (now === undefined) return mine;
    if (same(mine, was) || same(mine, now)) return now;
    if (!same(was, now)) throw new SceneSettingsChangedError();
    return mine;
  };
  const { name, fields, inPool } = decision;
  const ids = fields ? new Set([fields, seen.fields, before.fields].flatMap(Object.keys)) : [];
  const picked = [...ids].map((id) => [id, pick(fields![id], seen.fields[id], before.fields[id])] as const);
  return {
    ...decision,
    ...(name === undefined ? {} : { name: pick<string | undefined>(name, seen.name, before.name) }),
    ...(inPool === undefined ? {} : { inPool: pick(inPool, seen.inPool, before.inPool) }),
    ...(fields ? { fields: Object.fromEntries(picked.filter(([, value]) => value !== undefined)) as SceneFields } : {}),
  };
}

export function decideScene(
  db: Db,
  gameId: string,
  scene: string,
  decided: SceneDecision,
  seen?: SeenSettings,
): SceneSettings {
  return db.transaction((tx) => {
    const { checkedRev, ...before } = sceneSettings(tx, gameId, scene);
    const decision = seen ? merged(before, decided, seen) : decided;
    /* The game checked the scene with its old values. A refusal stands until it has seen the new ones. */
    const checked = !decision.fields || canonical(decision.fields) === canonical(before.fields);
    const kept = checked && checkedRev !== undefined ? { checkedRev } : {};
    awaitCommit(tx, gameId, 'scene', scene);
    return save(tx, gameId, scene, { ...before, ...kept, ...decision, inherited: false });
  });
}

/** What the game said about a revision; undefined when the scene's fields have changed since it was asked. */
export function recordSceneCheck(
  db: Conn,
  gameId: string,
  scene: string,
  check: { rev: number; fields: SceneFields; refused: string | null },
): SceneSettings | undefined {
  const before = sceneSettings(db, gameId, scene);
  if (canonical(before.fields) !== canonical(check.fields)) return undefined;
  return save(db, gameId, scene, { ...before, checkedRev: check.rev, refused: check.refused ?? undefined });
}

/** A scene in the editor's list, with what the creator and the game decided about it. */
export function listedScene(summary: SceneSummary, settings: SceneSettings) {
  const { name, fields, inPool, refused, checkedRev } = settings;
  return {
    ...summary,
    ...(name === undefined ? {} : { name }),
    fields,
    inPool,
    ...(refused === undefined ? {} : { refused }),
    checked: checkedRev === summary.rev,
  };
}
