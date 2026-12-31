import { z } from 'zod';

import { Id } from './api.js';
import { IsoTimeSchema, RevisionSchema, StableIdSchema, patchSchema } from './design-log.js';
import { OfferTake, SavedClash } from './offer-contents.js';

export const BranchSchema = z.looseObject({
  id: StableIdSchema,
  gameId: StableIdSchema,
  name: z.string().min(1),
  gitRef: z.string().min(1),
  forkPoint: z
    .looseObject({
      parentBranchId: StableIdSchema,
      parentRev: RevisionSchema,
      gitSha: z
        .string()
        .regex(/^[0-9a-f]{40}$/)
        .nullable(),
    })
    .nullable(),
  headRev: RevisionSchema,
  latestBuildId: StableIdSchema.nullable(),
  status: z.enum(['active', 'archived', 'merged']),
  createdBy: StableIdSchema,
  createdAt: IsoTimeSchema,
  /** When somebody else's push to the version's branch was found. Its changes are saved in the studio only since then. */
  changedOutside: IsoTimeSchema.optional(),
});
export type Branch = z.infer<typeof BranchSchema>;

export const FieldChangeSchema = z.looseObject({
  path: z.string(),
  before: z.unknown(),
  after: z.unknown(),
  txId: StableIdSchema,
});
export type FieldChange = z.infer<typeof FieldChangeSchema>;

export const SideDeltaSchema = z.record(z.string(), z.union([FieldChangeSchema, z.literal('deleted')]));
export type SideDelta = z.infer<typeof SideDeltaSchema>;

const conflictSideSchema = z.union([FieldChangeSchema, z.literal('deleted'), z.literal('removed_by_build')]);
const resolutionSchema = z.union([z.enum(['ours', 'theirs', 'both']), z.looseObject({ value: z.unknown() })]);

export const MergeConflictSchema = z.looseObject({
  id: StableIdSchema,
  path: z.string(),
  entityId: StableIdSchema.optional(),
  controlId: z.string().optional(),
  kind: z.enum(['both_changed', 'delete_vs_edit', 'control_removed']),
  ours: conflictSideSchema,
  theirs: conflictSideSchema,
  /** Set when a scene, preset, fight or asset of an offer clashes, instead of a value of the design. */
  saved: SavedClash.optional(),
  resolution: resolutionSchema.optional(),
});
export type MergeConflict = z.infer<typeof MergeConflictSchema>;

/** A registered game has a uuid id; a copy made by the fork route has a stable one. */
const GameIdSchema = z.union([Id, StableIdSchema]);

/** A scene, preset or fight that a merged offer replaced in the editor. */
const ReplacedSave = z.strictObject({
  kind: z.enum(['scene', 'preset', 'fight']),
  id: z.string(),
  name: z.string(),
  /** What stood for it right after the merge: anything else means that somebody changed it since. */
  after: z.string(),
  /** The scene's revision; none for one that nobody had saved here. */
  rev: RevisionSchema.optional(),
  /** It had a change that git didn't have yet. */
  waited: z.literal(true).optional(),
  /** Its row, or a scene's settings; null where there was none. */
  row: z.record(z.string(), z.unknown()).nullable(),
});
export type ReplacedSave = z.infer<typeof ReplacedSave>;

export const MergePlanSchema = z.looseObject({
  id: StableIdSchema,
  gameId: GameIdSchema,
  sourceBranchId: StableIdSchema,
  /** Source revision captured when this merge plan was created. */
  sourceHeadRev: RevisionSchema.optional(),
  /** Immutable source build used by an offer, even if its branch advances. */
  sourceBuildId: StableIdSchema.optional(),
  /** Set when the source version belongs to another game: a fork's change offered back to its original. */
  sourceGameId: GameIdSchema.optional(),
  /** The commit of an offer that is merged in git, with the scenes, presets, fights, assets and code in it (#4912). */
  offeredCommit: OfferTake.shape.sha.optional(),
  /** The commit that brings an offer's files into Main with the version that took it. */
  carries: z
    .strictObject({
      sha: OfferTake.shape.sha,
      /** It is the offer itself, because its version has no commit. */
      offer: z.literal(true).optional(),
      /** The commit of Main that has it. */
      onMain: OfferTake.shape.sha.optional(),
      /** It has code or assets, which reach players only with a build of them; `built` once there was one. */
      rebuild: z.literal(true).optional(),
      built: z.literal(true).optional(),
      /** It put scenes, presets or fights into the editor. */
      saves: z.literal(true).optional(),
      /** The files that newer code of Main changed too. While it says so, nothing merges it in git, and it can be undone. */
      clashes: z.array(z.string()).optional(),
      /** What the editor had before those saves, for undoing the merge. Gone once Main has the files. */
      undo: z.array(ReplacedSave).optional(),
    })
    .optional(),
  targetBranchId: StableIdSchema,
  baseRev: RevisionSchema,
  auto: z.array(patchSchema),
  conflicts: z.array(MergeConflictSchema),
  code: z.union([z.enum(['clean', 'fast_forward']), z.looseObject({ conflictJobId: StableIdSchema })]),
  previewBuildId: StableIdSchema.optional(),
  status: z.enum(['planned', 'resolving', 'previewing', 'landed', 'abandoned']),
});
export type MergePlan = z.infer<typeof MergePlanSchema>;

/**
 * Voice merge tools map directly to the merge routes:
 * - list_conflicts(planId) reads GET .../merges/:planId
 * - resolve_conflict(planId, conflictId, resolution) posts to .../conflicts/:conflictId
 * - resolve_all(planId, 'ours' | 'theirs') posts to .../resolve-all
 */

export const BranchesFamilySchema = z.looseObject({
  branch: BranchSchema,
  fieldChange: FieldChangeSchema,
  sideDelta: SideDeltaSchema,
  mergeConflict: MergeConflictSchema,
  mergePlan: MergePlanSchema,
});

export const branchesSchemas = {
  'branches.v1': BranchesFamilySchema,
} satisfies Record<string, z.ZodType>;
