import type { SceneFields } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { canonical } from '@ogm/design-log';
import { and, eq } from 'drizzle-orm';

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

/** Reads the settings of all the game's scenes at once, for looking up one after another. */
export function allSceneSettings(db: Conn, gameId: string): (scene: string) => SceneSettings {
  const rows = db.select().from(schema.sceneSettings).where(eq(schema.sceneSettings.gameId, gameId)).all();
  const decided = new Map(rows.map((row) => [row.scene, fromRow(row)]));
  return (scene) => decided.get(scene) ?? undecided();
}

export function sceneSettings(db: Conn, gameId: string, scene: string): SceneSettings {
  const row = db
    .select()
    .from(schema.sceneSettings)
    .where(and(eq(schema.sceneSettings.gameId, gameId), eq(schema.sceneSettings.scene, scene)))
    .get();
  return row ? fromRow(row) : undecided();
}

function save(db: Conn, gameId: string, scene: string, settings: SceneSettings): SceneSettings {
  const row = {
    name: settings.name ?? null,
    fields: JSON.stringify(settings.fields),
    inPool: settings.inPool,
    checkedRev: settings.checkedRev ?? null,
    refused: settings.refused ?? null,
    deletedAt: settings.deleted ? new Date().toISOString() : null,
  };
  db.insert(schema.sceneSettings)
    .values({ gameId, scene, ...row })
    .onConflictDoUpdate({ target: [schema.sceneSettings.gameId, schema.sceneSettings.scene], set: row })
    .run();
  return settings;
}

export type SceneDecision = Partial<Pick<SceneSettings, 'name' | 'fields' | 'inPool' | 'deleted'>>;

export function decideScene(db: Conn, gameId: string, scene: string, decision: SceneDecision): SceneSettings {
  const { checkedRev, ...before } = sceneSettings(db, gameId, scene);
  /* The game checked the scene with its old values. A refusal stands until it has seen the new ones. */
  const checked = !decision.fields || canonical(decision.fields) === canonical(before.fields);
  const kept = checked && checkedRev !== undefined ? { checkedRev } : {};
  return save(db, gameId, scene, { ...before, ...kept, ...decision });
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
