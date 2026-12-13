import { z } from 'zod';

import { DesignDocSchema, IsoTimeSchema, RevisionSchema, Sha256Schema, StableIdSchema } from './design-log.js';

export const SaveSlotSchema = z.looseObject({
  userId: StableIdSchema,
  gameId: StableIdSchema,
  slotId: z.enum(['auto', '1', '2', '3']),
  kind: z.enum(['auto', 'manual']),
  label: z.string().optional(),
  headRevision: RevisionSchema,
  savedAt: IsoTimeSchema.optional(),
  thumbnail: z
    .string()
    .max(32768)
    .regex(/^data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}$/u)
    .optional(),
  status: z.enum(['ok', 'needs_migration', 'unsupported_old', 'incompatible_after_rollback']),
});
export type SaveSlot = z.infer<typeof SaveSlotSchema>;

const saveRevisionShape = {
  userId: StableIdSchema,
  gameId: StableIdSchema,
  slotId: z.string(),
  revision: RevisionSchema,
  branchId: StableIdSchema,
  buildId: StableIdSchema,
  releaseId: StableIdSchema.optional(),
  saveSchemaVersion: z.number().int().nonnegative(),
  sha256: Sha256Schema,
  deviceId: StableIdSchema,
  clientSeq: z.number().int().nonnegative(),
  reason: z.enum(['pause', 'checkpoint', 'interval', 'hidden', 'manual', 'migration', 'update']),
  migratedFromRevision: RevisionSchema.optional(),
  createdAt: IsoTimeSchema,
};

export const SaveRevisionSchema = z.looseObject({ ...saveRevisionShape, payload: z.instanceof(Uint8Array) });
export type SaveRevision = z.infer<typeof SaveRevisionSchema>;

/** JSON fixtures and emitted schemas carry byte payloads as base64 strings. */
export const SaveRevisionJsonSchema = z.looseObject({
  ...saveRevisionShape,
  payload: z.string().meta({ contentEncoding: 'base64' }),
});

export const PlayLeaseSchema = z.looseObject({
  userId: StableIdSchema,
  gameId: StableIdSchema,
  deviceId: StableIdSchema,
  tabId: StableIdSchema,
  expiresAt: IsoTimeSchema,
});
export type PlayLease = z.infer<typeof PlayLeaseSchema>;

export const AchievementDefSchema = z.looseObject({
  key: z.string(),
  title: z.string(),
  description: z.string(),
  icon: z.string(),
  hidden: z.boolean(),
  progress: z.looseObject({ target: z.number() }).optional(),
  retired: z.boolean().optional(),
});
export type AchievementDef = z.infer<typeof AchievementDefSchema>;

export const AnalyticsEventSchema = z.looseObject({
  ts: IsoTimeSchema,
  gameId: StableIdSchema,
  branchId: StableIdSchema,
  releaseId: StableIdSchema.optional(),
  env: z.enum(['draft', 'published']),
  pseudoUserId: z.string(),
  sessionId: z.string(),
  name: z.string(),
  scope: z.string().optional(),
  marker: z.string().optional(),
  outcome: z.enum(['complete', 'fail', 'quit']).optional(),
  props: z.record(z.string(), z.unknown()).optional(),
});
export type AnalyticsEvent = z.infer<typeof AnalyticsEventSchema>;

export const SavesFamilySchema = z.looseObject({
  saveSlot: SaveSlotSchema,
  saveRevision: SaveRevisionJsonSchema,
  playLease: PlayLeaseSchema,
  achievementDef: AchievementDefSchema,
  analyticsEvent: AnalyticsEventSchema,
});

export const savesSchemas = {
  'saves.v1': SavesFamilySchema,
} satisfies Record<string, z.ZodType>;

/** Saves live under their game: `/games/:gameId/saves[/:slotId]`, relative to the `/api/v1` prefix. */
export const SAVES_ROUTE = '/games/:gameId/saves';

/** A pending handheld copy. savedAt is the server's import time because device clocks may be untrusted. */
export type SaveImport = {
  id: string;
  deviceName: string;
  savedAt: string;
  slotId: SaveSlot['slotId'];
  schema: number;
};

export const ResolveSaveImportSchema = z.discriminatedUnion('action', [
  z.strictObject({ id: StableIdSchema, action: z.literal('use'), deviceId: StableIdSchema, tabId: StableIdSchema }),
  z.strictObject({ id: StableIdSchema, action: z.literal('dismiss') }),
]);
export type ResolveSaveImportRequest = z.infer<typeof ResolveSaveImportSchema>;

/**
 * The running build's save facts. The API judges each stored slot against the build that is playing, so a slot the
 * build cannot read is reported as such instead of comparing the slot with its own head schema.
 */
export type SaveListQuery = { schema: number; migratesFrom?: number };

export function savesPath(gameId: string, slotId?: SaveSlot['slotId']): string {
  const base = `/games/${encodeURIComponent(gameId)}/saves`;
  return slotId === undefined ? base : `${base}/${encodeURIComponent(slotId)}`;
}

export function savesImportsPath(gameId: string): string {
  return `${savesPath(gameId)}/imports`;
}

/** `savesPath` plus the build's schema, as the list route reads it. */
export function savesListPath(gameId: string, query: SaveListQuery): string {
  const params = new URLSearchParams({ schema: String(query.schema) });
  if (query.migratesFrom !== undefined) params.set('migratesFrom', String(query.migratesFrom));
  return `${savesPath(gameId)}?${params.toString()}`;
}

/** A named snapshot's id (#2330): `snap_` plus a UUID. */
export const PlaySnapshotIdSchema = z
  .string()
  .regex(/^snap_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u);

/** What the running game serialized for a snapshot: the same shape as a save write. */
export const PlaySnapshotSaveSchema = z.looseObject({
  saveSchemaVersion: z.number().int().nonnegative(),
  data: z.unknown(),
  thumbnail: SaveSlotSchema.shape.thumbnail,
});

/**
 * A named snapshot (#2330): one moment of play the host asked the game to serialize, kept apart from the player's save
 * slots. `?build=<buildId>&snapshot=<id>` reopens it on its build with a scenario run's isolation.
 */
export const PlaySnapshotSchema = z.looseObject({
  id: PlaySnapshotIdSchema,
  gameId: StableIdSchema,
  buildId: StableIdSchema,
  saveSchemaVersion: z.number().int().nonnegative(),
  name: z.string().min(1).max(80),
  authorId: StableIdSchema,
  createdAt: IsoTimeSchema,
  thumbnail: SaveSlotSchema.shape.thumbnail,
});
export type PlaySnapshot = z.infer<typeof PlaySnapshotSchema>;

/** One snapshot with the payload its link restores. */
export const PlaySnapshotWithSaveSchema = PlaySnapshotSchema.extend({ save: PlaySnapshotSaveSchema });
export type PlaySnapshotWithSave = z.infer<typeof PlaySnapshotWithSaveSchema>;

const CapturedDesignSchema = z.strictObject({
  rev: z.number().int().nonnegative(),
  buildId: StableIdSchema,
  doc: DesignDocSchema,
});
export const CreatePlaySnapshotSchema = z.strictObject({
  buildId: StableIdSchema,
  name: z.string().trim().min(1).max(80),
  save: PlaySnapshotSaveSchema,
  sourceSnapshotId: PlaySnapshotIdSchema.optional(),
  editorDesign: CapturedDesignSchema.optional(),
  playingDesign: CapturedDesignSchema.optional(),
  snapshotPermit: z.string().min(1).max(2048).optional(),
});
export type CreatePlaySnapshot = z.infer<typeof CreatePlaySnapshotSchema>;

/** Snapshots live under their game, beside its saves, relative to the `/api/v1` prefix. */
export const SNAPSHOTS_ROUTE = '/games/:gameId/snapshots';

export function snapshotsPath(gameId: string, snapshotId?: string): string {
  const base = `/games/${encodeURIComponent(gameId)}/snapshots`;
  return snapshotId === undefined ? base : `${base}/${encodeURIComponent(snapshotId)}`;
}

/** The link that reopens a snapshot: its game on its build, with the snapshot's payload mounted. */
export function snapshotPlayLink(origin: string, snapshot: Pick<PlaySnapshot, 'gameId' | 'buildId' | 'id'>): string {
  const url = new URL(`/g/${encodeURIComponent(snapshot.gameId)}`, origin);
  url.searchParams.set('build', snapshot.buildId);
  url.searchParams.set('snapshot', snapshot.id);
  return url.href;
}
