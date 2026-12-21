import { z } from 'zod';

/**
 * Asset provenance (#3214): the versioned receipt a producer writes for one agent-made output, and the record
 * `gm assets register --receipt` stores on the output's lock entry. A receipt is an assertion: only a trusted verifier
 * can clear its rights, so the stored record is never more than `asserted`.
 */
export const ASSET_PROVENANCE_SCHEMA = 'ogm.asset-provenance/1';

const sha256Schema = z.string().regex(/^[0-9a-f]{64}$/, 'sha256 must be 64 lowercase hex characters');
const labelSchema = z
  .string()
  .min(1)
  .max(120)
  // eslint-disable-next-line no-control-regex -- labels deliberately reject control characters.
  .regex(/^[^\u0000-\u001f\u007f-\u009f\u061c\u200e-\u200f\u202a-\u202e\u2066-\u2069]+$/, 'no control characters');

/** An opaque locator for private evidence (a prompt receipt, a rights review): a scheme and an id, never a path. */
export const provenanceRefSchema = z
  .string()
  .regex(/^[a-z][a-z0-9-]*:[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/, 'use an opaque <scheme>:<id> reference, not a path');

function normalizedRelativePath(path: string): boolean {
  if (path.includes('\\') || path.startsWith('/') || /^[A-Za-z]:/.test(path)) return false;
  const segments = path.split('/');
  return segments.every((segment) => segment !== '' && segment !== '.' && segment !== '..');
}

/** A normalized game-relative file path outside `.gm` and `node_modules`. */
export const gameRelativePathSchema = z
  .string()
  .min(1)
  .max(400)
  .refine(
    (path) =>
      normalizedRelativePath(path) && !path.split('/').some((part) => part === '.gm' || part === 'node_modules'),
    'use a normalized game-relative path outside .gm and node_modules',
  );

/** A normalized path of one file inside a source card's collection folder. */
export const cardMemberPathSchema = z
  .string()
  .min(1)
  .max(400)
  .refine(normalizedRelativePath, 'use a normalized card-relative member path');

export const provenanceKindSchema = z.enum(['generated', 'derivative', 'composition', 'hand-built']);
export type ProvenanceKind = z.infer<typeof provenanceKindSchema>;

export const provenanceInputSchema = z.strictObject({
  /** `contributing` inputs give bytes or expressive material and carry rights; `reference` inputs only guided. */
  role: z.enum(['contributing', 'reference']),
  /** A stable asset-card id (`t1:`/`t2:`) or a game-lock id (`t3:`). */
  id: z
    .string()
    .regex(/^t[123]:\S+$/, 'use a stable card or game-lock id')
    .max(300),
  /** SHA-256 of the exact input revision; a missing pin leaves the record unresolved. */
  pin: sha256Schema.optional(),
  /** The specific file inside the source card when the input is not its primary file. */
  member: cardMemberPathSchema.optional(),
});
export type ProvenanceInput = z.infer<typeof provenanceInputSchema>;

export const provenancePromptSchema = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('recorded'), ref: provenanceRefSchema }),
  z.strictObject({ status: z.literal('unavailable') }),
  z.strictObject({ status: z.literal('not-applicable') }),
]);

export const provenanceOutputSchema = z
  .strictObject({
    kind: z.enum(['model', 'anim', 'sprite', 'texture', 'vfx', 'audio', 'ui']),
    path: gameRelativePathSchema.optional(),
    blob: z
      .string()
      .regex(/^sha256:[0-9a-f]{64}$/)
      .optional(),
    sha256: sha256Schema,
  })
  .refine((output) => output.path !== undefined || output.blob !== undefined, 'name the output path or blob')
  .refine((output) => output.blob === undefined || output.blob === `sha256:${output.sha256}`, {
    message: 'blob identity must match sha256',
    path: ['blob'],
  });

/**
 * One transformation on the way to the output (#3217), oldest first: a recolour, a crop, a pixel finish. `from` is the
 * SHA-256 of the bytes the step started from (the selected take, a source card file, the previous step's output), so a
 * crop of a recolour stays tied to the selection before it.
 */
export const provenanceActionSchema = z.strictObject({
  action: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/, 'use a lowercase action name such as recolour or crop'),
  from: sha256Schema.optional(),
});
export type ProvenanceAction = z.infer<typeof provenanceActionSchema>;

export const assetProvenanceReceiptSchema = z.strictObject({
  schema: z.literal(ASSET_PROVENANCE_SCHEMA),
  kind: provenanceKindSchema,
  producer: z.strictObject({
    type: z.enum(['tool', 'skill']),
    name: labelSchema,
    version: labelSchema.optional(),
  }),
  ai_generated: z.boolean(),
  model: z.strictObject({ provider: labelSchema.optional(), name: labelSchema.optional() }).optional(),
  /** Raw prompts stay with the producer; the receipt holds only their status and an opaque reference. */
  prompt: provenancePromptSchema,
  output: provenanceOutputSchema,
  inputs: z.array(provenanceInputSchema).max(200),
  actions: z.array(provenanceActionSchema).max(64).optional(),
  /** `unresolved` when the producer knows some material input is missing from `inputs`. */
  lineage: z.enum(['complete', 'unresolved']),
  rights_evidence: provenanceRefSchema.optional(),
  /** A declared licence; without one an original output defaults to MIT. */
  license: labelSchema.optional(),
});
export type AssetProvenanceReceipt = z.infer<typeof assetProvenanceReceiptSchema>;

/** The record stored on a lock entry: the canonical receipt, its digest and what registration could establish. */
export const assetProvenanceRecordSchema = z.strictObject({
  receipt: assetProvenanceReceiptSchema,
  /** SHA-256 of the canonical receipt JSON; a rights grant binds to it together with the output SHA. */
  digest: sha256Schema,
  license_source: z.enum(['default', 'explicit', 'inherited', 'unresolved']),
  /** `asserted`: lineage resolved, awaiting a trusted grant. `unresolved`: evidence is missing; draft use only. */
  status: z.enum(['asserted', 'unresolved']),
  gaps: z.array(z.string().min(1)).optional(),
});
export type AssetProvenanceRecord = z.infer<typeof assetProvenanceRecordSchema>;

/** JSON with object keys sorted at every level: the byte form a record digest is taken over. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value).filter(([, item]) => item !== undefined);
    entries.sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export const provenanceSchemas = {
  'asset-provenance.receipt.v1': assetProvenanceReceiptSchema,
  'asset-provenance.record.v1': assetProvenanceRecordSchema,
} satisfies Record<string, z.ZodType>;
