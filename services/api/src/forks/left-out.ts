import { schema, type Db } from '@ogm/db';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';

import type { GameRow } from '../games/games.js';
import { CommitUnavailable } from '../releases/commit-client.js';
import type { ReleaseRuntime } from '../releases/service.js';
import { allSceneSettings, type SceneSettings } from '../scenes/settings.js';
import { readScene } from '../scenes/store.js';

const LeftOutSchema = z.object({
  changes: z.array(
    z.discriminatedUnion('kind', [
      z.object({ kind: z.enum(['scene', 'preset', 'fight']), name: z.string() }),
      z.object({ kind: z.literal('assets') }),
      /** Design changes made before the offered ones. */
      z.object({ kind: z.literal('earlier') }),
    ]),
  ),
  /** False when not everything could be looked at, so there may be more than `changes` names. */
  checked: z.boolean(),
});
/** What a copy's maker changed that an offer doesn't carry: it takes a range of the design's changes, nothing else (#4912). */
export type LeftOut = z.infer<typeof LeftOutSchema>;

const decided = ({ name, fields, inPool, deleted }: SceneSettings) =>
  name !== undefined || Object.keys(fields).length > 0 || !inPool || deleted;

/**
 * A copy starts without the original's saved scenes, but opening one stores the history its files came with. So a scene
 * was changed here when it has a revision younger than the copy, or a decision of its maker.
 */
function changedScenes(db: Db, copy: GameRow): LeftOut['changes'] {
  const settingsOf = allSceneSettings(db, copy.id);
  const stored = [schema.sceneHeads, schema.sceneSettings].flatMap((table) =>
    db.select({ scene: table.scene }).from(table).where(eq(table.gameId, copy.id)).all(),
  );
  const madeAt = Date.parse(copy.createdAt);
  return [...new Set(stored.map(({ scene }) => scene))].sort().flatMap((scene) => {
    const settings = settingsOf(scene);
    const log = readScene(db, copy.id, scene)?.log ?? [];
    const own = log.filter((revision) => Date.parse(revision.createdAt) >= madeAt);
    /* Made here and deleted again: the original never had it. */
    if (settings.deleted && log.length > 0 && own.length === log.length) return [];
    return own.length > 0 || decided(settings) ? [{ kind: 'scene' as const, name: settings.name || scene }] : [];
  });
}

/** A copy starts without saved presets and fights, so each one was made in it. */
function savedByName(db: Db, copy: GameRow): LeftOut['changes'] {
  const { editorSaved } = schema;
  return db
    .select({ kind: editorSaved.kind, name: editorSaved.label })
    .from(editorSaved)
    .where(and(eq(editorSaved.gameId, copy.id), isNull(editorSaved.deletedAt)))
    .orderBy(asc(editorSaved.kind), asc(editorSaved.label))
    .all();
}

/** Whether the copy has asset choices, all made in it because a copy starts without any; undefined when nobody can say. */
export async function hasAssetChoices(runtime: ReleaseRuntime, copy: GameRow): Promise<boolean | undefined> {
  try {
    const result = await runtime.commit.execute({
      kind: 'update_asset_allowlist',
      gameId: copy.id,
      additions: [],
      removals: [],
      includePackRules: true,
      includeDislikes: true,
      includeDecisions: true,
      includeScope: true,
    });
    if (!result.ok || !result.allowlist || !result.decisions || !result.scope) return undefined;
    const { allowlist, packRules, dislikes, decisions, scope } = result;
    return [
      allowlist.assets,
      packRules?.packs ?? [],
      packRules?.excluded ?? [],
      dislikes ?? [],
      decisions.assets,
      ...Object.values(scope.include),
      ...Object.values(scope.exclude),
    ].some((list) => list.length > 0);
  } catch (error) {
    if (error instanceof CommitUnavailable) return undefined;
    throw error;
  }
}

export function leftOutOf(db: Db, copy: GameRow, assetChoices: boolean | undefined, earlier: boolean): string {
  const leftOut: LeftOut = {
    changes: [
      ...(earlier ? [{ kind: 'earlier' as const }] : []),
      ...changedScenes(db, copy),
      ...savedByName(db, copy),
      ...(assetChoices ? [{ kind: 'assets' as const }] : []),
    ],
    checked: assetChoices !== undefined,
  };
  return JSON.stringify(leftOut);
}

/** An offer from before this was recorded was never checked. */
export function parseLeftOut(stored: string | null): LeftOut {
  return stored === null ? { changes: [], checked: false } : LeftOutSchema.parse(JSON.parse(stored));
}
