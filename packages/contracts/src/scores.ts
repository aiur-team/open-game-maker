import { z } from 'zod';

import { IsoTime } from './api.js';
import { RevisionSchema, StableIdSchema } from './design-log.js';
import { DevicePublicKeySchema } from './devices.js';
import { SaveRevisionSchema, SaveSlotSchema } from './saves.js';

const boardKey = z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/u);
// JCS requires Unicode scalar values in both strings and object keys.
const unicodePattern = /^(?:[^\uD800-\uDFFF]|[\uD800-\uDBFF][\uDC00-\uDFFF])*$/u;
const unicodeText = z.string().regex(unicodePattern, 'Expected well-formed Unicode');
const artifactId = z.string().min(1).max(200);
const signedArtifactId = artifactId.regex(unicodePattern, 'Expected well-formed Unicode');
const nonnegativeInt = z.number().int().nonnegative();
const rank = z.number().int().positive();
const playerName = unicodeText.min(1).max(24);
// Record hashes include the signature text, so require canonical unpadded base64url for 64 bytes.
const signature = z
  .string()
  .regex(/^[A-Za-z0-9_-]{85}[AQgw]$/u)
  .optional();

export const ScoreboardDefSchema = z.strictObject({
  key: boardKey,
  title: z.string().min(1).max(40),
  order: z.enum(['desc', 'asc']),
  unit: z.enum(['points', 'ms', 'count']),
  max: z.number().int().positive().optional(),
  minRunMs: nonnegativeInt.optional(),
});
export type ScoreboardDef = z.infer<typeof ScoreboardDefSchema>;

export const ScoreboardsSchema = z
  .array(ScoreboardDefSchema)
  .max(8)
  .refine((boards) => new Set(boards.map(({ key }) => key)).size === boards.length, 'Scoreboard keys must be unique');

/** S5: household scores are visible to signed-in instance users who can play the game. */
export const ScoreScopeSchema = z.enum(['mine', 'device', 'household']);
export type ScoreScope = z.infer<typeof ScoreScopeSchema>;

const runFields = {
  durationMs: nonnegativeInt.optional(),
  mode: unicodeText.max(64).optional(),
  seed: z.number().int().optional(),
};
// Optional metadata can be present as undefined in a bridge message and is omitted on the JSON wire.
const runMetadata = z.union([z.number().int(), unicodeText.max(64)]).optional();
const runShape = z.object(runFields).catchall(runMetadata);
const { properties: runProperties, additionalProperties: runAdditionalProperties } = z.toJSONSchema(runShape);
// Validate without rebuilding the object so signed metadata retains every own key.
const recordedRun = z
  .unknown()
  .refine((run): run is z.infer<typeof runShape> => {
    if (!runShape.safeParse(run).success) return false;
    const prototype = Object.getPrototypeOf(run);
    if (prototype !== Object.prototype && prototype !== null) return false;
    if (!Object.keys(run as object).every((key) => unicodePattern.test(key))) return false;
    // Zod skips this own key in catchall objects, so validate its value explicitly.
    const property = Object.getOwnPropertyDescriptor(run, '__proto__');
    return property === undefined || runMetadata.safeParse(property.value).success;
  }, 'Invalid run metadata')
  .meta({
    type: 'object',
    properties: runProperties,
    propertyNames: { pattern: unicodePattern.source },
    additionalProperties: runAdditionalProperties,
  });

export const ScoreEntryInputSchema = z.object({
  value: nonnegativeInt,
  player: unicodeText.min(1).max(12).optional(),
  run: recordedRun.optional(),
});
export type ScoreEntryInput = z.infer<typeof ScoreEntryInputSchema>;

export const ScoreSubmitResultSchema = z.strictObject({
  id: z.string().min(1),
  status: z.enum(['accepted', 'duplicate', 'flagged', 'pending', 'test']),
  personalBest: z.boolean(),
  rank: rank.optional(),
});
export type ScoreSubmitResult = z.infer<typeof ScoreSubmitResultSchema>;

export const ScoreRowSchema = z.strictObject({
  player: z.string(),
  value: z.number().int(),
  at: IsoTime.optional(),
  source: z.enum(['web', 'device']).optional(),
  mine: z.boolean().optional(),
  flagged: z.boolean().optional(),
});
export type ScoreRow = z.infer<typeof ScoreRowSchema>;

export function recordId(device: string, seq: number): string {
  return `${device}:${seq}`;
}

function checkRecordId(record: { id: string; device: string; seq: number }, ctx: z.RefinementCtx): void {
  if (record.id !== recordId(record.device, record.seq)) {
    ctx.addIssue({ code: 'custom', path: ['id'], message: 'Record id must match device:seq' });
  }
}

/**
 * sig = base64url(Ed25519(seed, utf8(JCS(record without "sig")))).
 * prev = base64url(SHA-256(utf8(JCS(previous score record in the same game file, including its sig)))).
 * The first score in a game file has an empty prev. JCS is RFC 8785 canonical JSON.
 */
const recordFields = {
  v: z.literal(1),
  id: z.string().min(1),
  device: StableIdSchema,
  seq: nonnegativeInt,
  game: signedArtifactId,
  // An exported published build can exist before a release names it.
  release: signedArtifactId.optional(),
  build: signedArtifactId,
  profile: StableIdSchema,
  at: IsoTime,
  clock: z.enum(['trusted', 'untrusted']),
  sig: signature,
};

export const ScoreRecordSchema = z
  .strictObject({
    ...recordFields,
    type: z.literal('score'),
    player: playerName,
    board: boardKey,
    value: z.number().int(),
    run: recordedRun.optional(),
    prev: z.union([z.literal(''), z.string().regex(/^[A-Za-z0-9_-]{43}$/u)]),
  })
  .superRefine(checkRecordId);
export type ScoreRecord = z.infer<typeof ScoreRecordSchema>;

// Accept JSON values without rebuilding the tree or changing the data signed by the device.
const saveData = z.unknown().refine((data) => {
  const pending: { value: unknown; childrenChecked?: true }[] = [{ value: data }];
  const visited = new WeakMap<object, 'visiting' | 'checked'>();
  while (pending.length > 0) {
    const { value, childrenChecked } = pending.pop()!;
    if (value === null || typeof value === 'boolean') continue;
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) return false;
      continue;
    }
    if (typeof value === 'string') {
      if (!unicodePattern.test(value)) return false;
      continue;
    }
    if (typeof value !== 'object') return false;
    if (childrenChecked) {
      visited.set(value, 'checked');
      continue;
    }
    const priorVisit = visited.get(value);
    if (priorVisit === 'visiting') return false;
    if (priorVisit === 'checked') continue;

    const array = Array.isArray(value);
    const prototype = Object.getPrototypeOf(value);
    if (!array && prototype !== Object.prototype && prototype !== null) return false;
    const entries = Object.entries(value);
    if (array && entries.length !== value.length) return false;
    visited.set(value, 'visiting');
    pending.push({ value, childrenChecked: true });
    for (const [index, [key, child]] of entries.entries()) {
      if (array ? key !== String(index) : !unicodePattern.test(key)) return false;
      pending.push({ value: child });
    }
  }
  return true;
}, 'Save data must be JSON with finite numbers and well-formed Unicode');

export const SaveRecordSchema = z
  .strictObject({
    ...recordFields,
    type: z.literal('save'),
    slot: SaveSlotSchema.shape.slotId,
    reason: SaveRevisionSchema.shape.reason,
    baseRevision: RevisionSchema,
    saveSchemaVersion: nonnegativeInt,
    // Preserve the game's parsed JSON payload for signature verification and import.
    data: saveData,
  })
  .superRefine(checkRecordId);
export type SaveRecord = z.infer<typeof SaveRecordSchema>;

const profileFields = {
  profileId: StableIdSchema,
  name: playerName,
};

export const SyncHeaderSchema = z.strictObject({
  v: z.literal(1),
  type: z.literal('header'),
  device: StableIdSchema,
  publicKey: DevicePublicKeySchema,
  runtime: unicodeText.min(1).max(60),
  profiles: z.array(
    z.strictObject({
      ...profileFields,
      color: unicodeText.optional(),
      createdAt: IsoTime.optional(),
    }),
  ),
  fromSeq: nonnegativeInt,
  toSeq: nonnegativeInt,
  sig: signature,
});
export type SyncHeader = z.infer<typeof SyncHeaderSchema>;

export const DeviceRecordSchema = z.discriminatedUnion('type', [ScoreRecordSchema, SaveRecordSchema, SyncHeaderSchema]);
export type DeviceRecord = z.infer<typeof DeviceRecordSchema>;

export type DeviceRecordParseResult =
  | { status: 'ok'; record: DeviceRecord }
  | { status: 'unsupported'; v: number; id?: string }
  | { status: 'invalid'; issues: z.ZodError['issues'] };

const newerRecord = z.object({ v: z.number().int().gt(1), type: z.string(), id: z.unknown().optional() });

export function parseDeviceRecord(raw: unknown): DeviceRecordParseResult {
  const newer = newerRecord.safeParse(raw);
  if (newer.success) {
    const { v, id } = newer.data;
    return { status: 'unsupported', v, ...(typeof id === 'string' && id.length > 0 ? { id } : {}) };
  }
  const result = DeviceRecordSchema.safeParse(raw);
  return result.success ? { status: 'ok', record: result.data } : { status: 'invalid', issues: result.error.issues };
}

export const SCORE_FLAGS = [
  'unsigned',
  'unsigned_device',
  'bad_signature',
  'implausible_value',
  'too_fast',
  'seq_reused',
  'chain_gap',
  'clock_future',
  'burst',
  'unknown_board',
] as const;

const outcomeFields = {
  flags: z.array(z.string()).optional(),
  reason: z.string().optional(),
  importId: artifactId.optional(),
  headRevision: RevisionSchema.optional(),
  revision: RevisionSchema.optional(),
};
export const RecordOutcomeSchema = z.discriminatedUnion('status', [
  z.strictObject({
    ...outcomeFields,
    id: z.string().min(1),
    status: z.enum(['accepted', 'duplicate', 'flagged', 'save_applied', 'save_conflict']),
  }),
  z.strictObject({
    ...outcomeFields,
    // Rejected and unsupported input may not have an identifier. Results retain input order.
    id: z.string().min(1).optional(),
    status: z.enum(['rejected', 'unsupported']),
  }),
]);
export type RecordOutcome = z.infer<typeof RecordOutcomeSchema>;

export const DeviceSyncRequestSchema = z.strictObject({
  header: SyncHeaderSchema,
  // Records are parsed independently so a bad line does not reject an entire batch.
  records: z.array(z.unknown()).max(500),
});
export type DeviceSyncRequest = z.infer<typeof DeviceSyncRequestSchema>;

export const DeviceSyncResponseSchema = z.strictObject({
  results: z.array(RecordOutcomeSchema),
  syncedThrough: nonnegativeInt,
});
export type DeviceSyncResponse = z.infer<typeof DeviceSyncResponseSchema>;

export const DeviceStateResponseSchema = z.strictObject({
  games: z.array(
    z.strictObject({
      gameId: artifactId,
      latestReleaseId: artifactId.nullable(),
      updateUrl: z.string().min(1).nullable(),
      saves: z.array(
        z.strictObject({
          profileId: StableIdSchema,
          slotId: SaveSlotSchema.shape.slotId,
          headRevision: RevisionSchema,
          saveSchemaVersion: nonnegativeInt,
          payloadGzipB64: z.base64(),
        }),
      ),
      bests: z.array(
        z.strictObject({
          board: boardKey,
          player: ScoreRowSchema.shape.player,
          value: z.number().int(),
          profileId: StableIdSchema.optional(),
        }),
      ),
    }),
  ),
  profiles: z.array(z.strictObject({ ...profileFields, userId: artifactId.nullable() })),
});
export type DeviceStateResponse = z.infer<typeof DeviceStateResponseSchema>;

export const WebScoreSubmitSchema = z.strictObject({
  id: StableIdSchema.regex(/^web_/u),
  board: boardKey,
  ...ScoreEntryInputSchema.shape,
  buildId: signedArtifactId,
  releaseId: signedArtifactId.optional(),
});
export type WebScoreSubmit = z.infer<typeof WebScoreSubmitSchema>;

export const ScoreListQuerySchema = z.strictObject({
  board: boardKey,
  scope: ScoreScopeSchema.exclude(['device']).optional(),
  limit: rank.max(50).optional(),
});

export const ScoreListResponseSchema = z.strictObject({
  board: ScoreboardDefSchema,
  entries: z
    .array(
      ScoreRowSchema.extend({
        rank,
        at: IsoTime,
        source: ScoreRowSchema.shape.source.unwrap(),
        deviceName: z.string().nullable().optional(),
      }),
    )
    .max(50),
  mine: z.strictObject({ value: ScoreRowSchema.shape.value, rank: rank.optional() }).nullable(),
});
export type ScoreListResponse = z.infer<typeof ScoreListResponseSchema>;

/** Score endpoints are relative to the `/api/v1` prefix. */
export function scoresPath(gameId: string): string {
  return `/games/${encodeURIComponent(gameId)}/scores`;
}

export const scoresSchemas = {
  'scores.score-record.v1': ScoreRecordSchema,
  'scores.save-record.v1': SaveRecordSchema,
  'scores.sync-header.v1': SyncHeaderSchema,
  'scores.device-sync.request.v1': DeviceSyncRequestSchema,
  'scores.device-sync.response.v1': DeviceSyncResponseSchema,
  'scores.list.v1': ScoreListResponseSchema,
  'scores.web-submit.v1': WebScoreSubmitSchema,
} satisfies Record<string, z.ZodType>;
