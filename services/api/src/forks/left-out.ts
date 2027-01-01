import { isDeepStrictEqual } from 'node:util';

import type { Branch } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { and, asc, eq, isNull, ne, or } from 'drizzle-orm';
import { z } from 'zod';

import type { GameRow } from '../games/games.js';
import { CommitUnavailable } from '../releases/commit-client.js';
import type { ReleaseRuntime } from '../releases/service.js';
import { allSceneSettings, type SceneSettings } from '../scenes/settings.js';
import { readScene } from '../scenes/store.js';
import { FROM_ORIGINAL } from './inherited-saves.js';
import type { OfferCommit } from './offer-commit.js';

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

const decided = ({ name, fields, inPool, deleted, inherited }: SceneSettings) =>
  !inherited && (name !== undefined || Object.keys(fields).length > 0 || !inPool || deleted);

/**
 * A copy starts with the scenes of its original and their history. So a scene was changed here when it has a revision
 * younger than the copy, or a decision of its maker.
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

/** Presets and fights that were made or changed in the copy, and those of the original that were deleted in it. */
function savedByName(db: Db, copy: GameRow): LeftOut['changes'] {
  const { editorSaved } = schema;
  return db
    .select({ kind: editorSaved.kind, name: editorSaved.label })
    .from(editorSaved)
    .where(
      and(
        eq(editorSaved.gameId, copy.id),
        or(
          and(isNull(editorSaved.deletedAt), ne(editorSaved.createdBy, FROM_ORIGINAL)),
          and(eq(editorSaved.createdBy, FROM_ORIGINAL), ne(editorSaved.updatedAt, copy.createdAt)),
        ),
      ),
    )
    .orderBy(asc(editorSaved.kind), asc(editorSaved.label))
    .all();
}

/** The copy's asset choices, now or at one of its commits; undefined when nobody can say. */
async function assetChoices(runtime: ReleaseRuntime, copy: GameRow, at?: string) {
  const result = await runtime.commit.execute({
    kind: 'update_asset_allowlist',
    gameId: copy.id,
    additions: [],
    removals: [],
    includePackRules: true,
    includeDislikes: true,
    includeDecisions: true,
    includeScope: true,
    ...(at === undefined ? {} : { at }),
  });
  if (!result.ok || !result.allowlist || !result.decisions || !result.scope) return undefined;
  const { allowlist, packRules, dislikes, decisions, scope } = result;
  /* Not `revision`, which is new after every write. */
  const { packs = [], excluded = [] } = packRules ?? {};
  return { assets: allowlist.assets, packs, excluded, dislikes: dislikes ?? [], decisions: decisions.assets, scope };
}

/**
 * Whether the copy's asset choices are other than those it started with, which are the original's at that time;
 * undefined when nobody can say. Its first build is the commit that made the copy.
 */
export async function changedAssetChoices(
  db: Db,
  runtime: ReleaseRuntime,
  copy: GameRow,
): Promise<boolean | undefined> {
  const { builds } = schema;
  const first = db
    .select({ gitSha: builds.gitSha })
    .from(builds)
    .where(eq(builds.gameId, copy.id))
    .orderBy(asc(builds.createdAt), asc(builds.id))
    .get();
  if (!first) return undefined;
  try {
    const started = await assetChoices(runtime, copy, first.gitSha);
    const now = started && (await assetChoices(runtime, copy));
    return now && !isDeepStrictEqual(started, now);
  } catch (error) {
    if (error instanceof CommitUnavailable) return undefined;
    throw error;
  }
}

type Offered = Pick<OfferCommit, 'offeredCommit'> & { branch: Branch; fromRev: number };

export function leftOutOf(db: Db, copy: GameRow, assetsChanged: boolean | undefined, offered: Offered): string {
  /* A commit holds all that the maker changed. */
  if (offered.offeredCommit !== null) return JSON.stringify({ changes: [], checked: true } satisfies LeftOut);
  const earlier = offered.fromRev > 1 || (offered.branch.forkPoint?.parentRev ?? 0) > 0;
  const leftOut: LeftOut = {
    changes: [
      ...(earlier ? [{ kind: 'earlier' as const }] : []),
      ...changedScenes(db, copy),
      ...savedByName(db, copy),
      ...(assetsChanged ? [{ kind: 'assets' as const }] : []),
    ],
    checked: assetsChanged !== undefined,
  };
  return JSON.stringify(leftOut);
}

/** An offer from before this was recorded was never checked. */
export function parseLeftOut(stored: string | null): LeftOut {
  return stored === null ? { changes: [], checked: false } : LeftOutSchema.parse(JSON.parse(stored));
}
