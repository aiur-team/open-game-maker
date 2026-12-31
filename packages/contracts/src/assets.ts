import { z } from 'zod';

import { assetCardMetaDefs, type AssetCard } from './card.generated.js';
import { assetProvenanceRecordSchema } from './asset-provenance.js';
import { assetCreditSchema } from './credits.js';

export const webTierSchema = z.enum(['desktop', 'mobile', 'low']);
export type WebTier = z.infer<typeof webTierSchema>;
export const tierSchema = z.enum([...webTierSchema.options, 'mini']);
export type Tier = z.infer<typeof tierSchema>;

/**
 * Additive revision within `version: 1` for both the lock and the manifest; readers accept any minor.
 * 1: entries may carry `meta` (card sprite/rig/kit/geometry blocks).
 * 2: build manifests use content-addressed `/a/` URLs and may be accompanied by a cache plan.
 * 3: lock entries may carry normalized legal-credit metadata.
 * 4: lock entries may name the curated asset set their pack belongs to (`set`).
 * 5: lock entries may carry typed asset-generation provenance.
 * 6: lock and manifest entries may name a lazy asset phase.
 * 7: lock and manifest entries may carry Game Maker provenance.
 * 8: manifest model entries may list coarser `lod` files per tier.
 * 9: lock entries may carry an asset-provenance record (`provenance`).
 * 10: manifest assets built from a stand-in say so (`standIn`).
 */
export const ASSETS_SCHEMA_MINOR = 10;
const minorSchema = z.number().int().min(0).optional();

export const loadPhaseSchema = z.enum(['boot', 'ready', 'stream']);
export type LoadPhase = z.infer<typeof loadPhaseSchema>;

/** Game asset residency, independent of the cache plan's ready/stream scheduling. */
export const assetPhaseSchema = z.string().regex(/^(?:boot|lazy:[a-z0-9]+(?:[._-][a-z0-9]+)*)$/);

/**
 * Lazy group for music cards the editor asset picker locks into a game (#2341). A lazy entry stays out of the boot
 * download and the game fetches it by id when it plays it; its `music` group key makes `gm build assets` treat it as
 * streamed music and budget it under `assetBudgets.lazy.music` when the game tracks one.
 */
export const SLOT_MUSIC_PHASE = 'lazy:music-slots';
/**
 * Largest song in bytes that {@link SLOT_MUSIC_PHASE} takes, recorded when a game tracks no budget for it: half the
 * stream-only ceiling. It holds for each song, because the game downloads one when it plays, never the whole group.
 */
export const SLOT_MUSIC_BUDGET = { mobile: 16 * 1024 * 1024, desktop: 32 * 1024 * 1024 } as const;
/** Most assets one editor change can add to a game's slots. One commit locks them, so all of them get in or none. */
export const SLOT_ASSET_LIMIT = 100;

export const cacheEntryKindSchema = z.enum([
  'code',
  'model',
  'texture',
  'sprite',
  'sfx',
  'music',
  'voice',
  'font',
  'data',
]);
export type CacheEntryKind = z.infer<typeof cacheEntryKindSchema>;

const digestSchema = z.string().regex(/^[0-9a-f]{64}$/);
const tierOrWildcardSchema = z.enum([...tierSchema.options, '*']);

export const cachePlanEntrySchema = z.looseObject({
  sha256: digestSchema,
  url: z.string().min(1),
  /** Original build-relative path for publisher and host lookup; `url` is the shared content address. */
  sourcePath: z.string().min(1).optional(),
  bytes: z.number().int().min(0),
  kind: cacheEntryKindSchema,
  phase: loadPhaseSchema,
  tiers: z.array(tierOrWildcardSchema).min(1),
  ids: z.array(z.string().min(1)).optional(),
  assetPhasesByTier: z.partialRecord(tierSchema, z.array(assetPhaseSchema)).optional(),
});
export type CachePlanEntry = z.infer<typeof cachePlanEntrySchema>;

const cacheTotalSchema = z.strictObject({
  bytes: z.number().int().min(0),
  files: z.number().int().min(0),
});
const phaseTotalsSchema = z.strictObject({
  boot: cacheTotalSchema,
  ready: cacheTotalSchema,
  stream: cacheTotalSchema,
});
const tierTotalsSchema = z.strictObject({
  desktop: phaseTotalsSchema,
  mobile: phaseTotalsSchema,
  low: phaseTotalsSchema,
  mini: phaseTotalsSchema.optional(),
});
const tierBytesSchema = z.strictObject({
  desktop: z.number().int().min(0),
  mobile: z.number().int().min(0),
  low: z.number().int().min(0),
  mini: z.number().int().min(0).optional(),
});

export const cachePlanSchema = z
  .looseObject({
    version: z.literal(1),
    gameId: z.string(),
    buildId: z.string(),
    built: z.iso.datetime(),
    sdkVersion: z.string(),
    tiers: z.array(tierSchema).min(1),
    entries: z.array(cachePlanEntrySchema),
    totals: tierTotalsSchema,
    lineage: z
      .strictObject({
        previousBuildId: z.string().min(1),
        added: z.array(digestSchema),
        removed: z.array(digestSchema),
        addedBytes: tierBytesSchema,
      })
      .optional(),
  })
  .refine((plan) => !plan.tiers.includes('mini') || plan.totals.mini !== undefined, {
    path: ['totals', 'mini'],
    message: 'cache plans declaring the mini tier require mini totals',
  })
  .meta({
    if: { properties: { tiers: { type: 'array', contains: { const: 'mini' } } } },
    then: { properties: { totals: { type: 'object', properties: { mini: {} }, required: ['mini'] } } },
  });
export type CachePlan = z.infer<typeof cachePlanSchema>;

const fileEntrySchema = z.looseObject({
  bytes: z.number().int().min(0),
  tris: z.number().int().min(0).optional(),
  gpuTexMB: z.number().min(0).optional(),
  decoders: z.array(z.enum(['meshopt', 'draco', 'ktx2'])),
});

type CardMetadataBlock = 'sprite' | 'rig' | 'kit' | 'geometry' | 'generation' | 'generated';

/** Re-uses the asset-card `$defs` block (generated from asset-card.schema.json), never a local copy. */
function cardMetadataBlock<K extends CardMetadataBlock>(block: K): z.ZodType<NonNullable<AssetCard[K]>> {
  const $defs = assetCardMetaDefs as Record<string, z.core.JSONSchema.JSONSchema>;
  return z.fromJSONSchema({ $defs, $ref: `#/$defs/${block}` }) as z.ZodType<NonNullable<AssetCard[K]>>;
}

/** Strings in `meta` reach the public manifest: no absolute, home-relative or parent-escaping paths. */
function unsafeMetaString(value: string): boolean {
  if (/^(?:[/\\~]|[A-Za-z]:[\\/])/.test(value)) return true;
  return value.split(/[/\\]/).includes('..');
}

function checkMetaStrings(value: unknown, path: PropertyKey[], ctx: z.RefinementCtx): void {
  if (typeof value === 'string') {
    if (unsafeMetaString(value)) {
      ctx.addIssue({ code: 'custom', path, message: 'meta paths must be relative and stay inside the asset' });
    }
  } else if (Array.isArray(value)) {
    value.forEach((item, index) => checkMetaStrings(item, [...path, index], ctx));
  } else if (value !== null && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) checkMetaStrings(item, [...path, key], ctx);
  }
}

export const assetMetadataSchema = z
  .strictObject({
    sprite: cardMetadataBlock('sprite').optional(),
    rig: cardMetadataBlock('rig').optional(),
    kit: cardMetadataBlock('kit').optional(),
    geometry: cardMetadataBlock('geometry').optional(),
    generation: cardMetadataBlock('generation').optional(),
    generated: cardMetadataBlock('generated').optional(),
  })
  .superRefine((meta, ctx) => checkMetaStrings(meta, [], ctx));
export type AssetMetadata = z.infer<typeof assetMetadataSchema>;

const assetEntrySchema = z.looseObject({
  phase: assetPhaseSchema.optional(),
  /** Per-tier file names (or `*` for every tier); the loader never derives names. */
  file: z.partialRecord(z.enum([...tierSchema.options, '*']), z.string().min(1)),
  mesh: z.string().optional(),
  bounds: z.tuple([z.number(), z.number(), z.number()]).optional(),
  /** Coarser levels after the tier's `file`, finest first, for a runtime `THREE.LOD`. */
  lod: z.partialRecord(tierSchema, z.array(z.string().min(1))).optional(),
  source: z.looseObject({ pack: z.string(), version: z.string(), path: z.string() }).optional(),
  meta: assetMetadataSchema.optional(),
  /** Built from a stand-in, on a machine that may not have the original (#4694). Such a build cannot be published. */
  standIn: z.literal(true).optional(),
  license: z.looseObject({
    id: z.string().min(1),
    attribution: z.string().optional(),
    use: z.enum(['any', 'personal', 'inspiration']),
  }),
});

/** C4 §5.2 build manifest (`public/assets/manifest.json`), produced by OGM-063. */
export const assetManifestSchema = z
  .looseObject({
    version: z.literal(1),
    minor: minorSchema,
    built: z.iso.datetime().optional(),
    tiers: z.array(tierSchema).min(1),
    files: z.record(z.string().min(1), fileEntrySchema),
    assets: z.record(z.string().min(1), assetEntrySchema),
  })
  .superRefine((manifest, ctx) => {
    for (const [id, asset] of Object.entries(manifest.assets)) {
      for (const [tier, name] of Object.entries(asset.file)) {
        if (name !== undefined && !(name in manifest.files)) {
          ctx.addIssue({
            code: 'custom',
            path: ['assets', id, 'file', tier],
            message: `file ${name} is not listed in files`,
          });
        }
      }
      for (const [tier, names] of Object.entries(asset.lod ?? {})) {
        for (const name of names ?? []) {
          if (!(name in manifest.files)) {
            ctx.addIssue({
              code: 'custom',
              path: ['assets', id, 'lod', tier],
              message: `file ${name} is not listed in files`,
            });
          }
        }
      }
    }
  });
export type AssetManifest = z.infer<typeof assetManifestSchema>;

/** C4 §3.2 signals plus a `?tier=` override; implemented by OGM-026. */
export type PickTier = () => WebTier;

/** Implemented by OGM-026; the engine supplies the concrete mesh and texture types. */
export interface AssetLoader<Mesh = unknown, Texture = unknown> {
  preload(ids: string[]): Promise<void>;
  mesh(id: string): Promise<Mesh>;
  texture(id: string): Promise<Texture>;
  audio(id: string): Promise<AudioBuffer>;
}

// ---- lockfile (OGM-062 edits below this line) ----

export const styleFamilyIdSchema = z.enum([
  'chunky-low-poly',
  'detailed-low-poly',
  'simple-low-poly',
  'stylized-3d',
  'pixel-art',
  'flat-cartoon',
  'isometric-2d',
  'sketch',
  'photoreal',
  'any',
]);
export type StyleFamilyId = z.infer<typeof styleFamilyIdSchema>;

/** Simple low poly's packs now belong to Detailed low poly; keep existing lockfiles readable. */
export function canonicalStyleFamily(id: string): string {
  return id === 'simple-low-poly' ? 'detailed-low-poly' : id;
}

export const povIdSchema = z.enum(['iso', 'topdown', 'side', 'follow', 'fps', 'orbit', 'fixed']);
export type PovId = z.infer<typeof povIdSchema>;

export const useSchema = z.enum([
  'in-game',
  'placeholder',
  'derive-layout',
  'style-reference',
  'vision-input',
  'edit-audio',
  'derive-audio',
]);

/** Game-owned files use `t3:<game-slug>/<normalized-repo-path>`; `path` retains the actual filename. */
export const lockAssetIdSchema = z
  .string()
  .regex(
    /^(?:t[12]:[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9/._-]*@[A-Za-z0-9._-]+|t3:[A-Za-z0-9][A-Za-z0-9_-]*\/[a-z0-9][a-z0-9/._-]*)$/,
    'invalid lock asset id',
  );

/** Sort asset ids using the same codepoint order required by assets.lock.json. */
export function compareLockAssetIds(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

export const lockEntrySchema = z.looseObject({
  phase: assetPhaseSchema.optional(),
  id: lockAssetIdSchema,
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  path: z.string().min(1),
  /**
   * Where `gm build assets` finds the bytes (D-ASSETS-REFERENCE): `library` reads `path` inside the pack's extracted
   * folder under `OGM_ASSETS_ROOT`, `blob` reads the instance blob store by `sha256`, `vendored` reads `path` in the
   * repo. Absent on older locks, which still hold repo copies.
   */
  source: z.enum(['library', 'blob', 'vendored']).optional(),
  /** Companion and texture files beside the primary `path`, each pinned by sha256. */
  files: z.array(z.object({ path: z.string().min(1), sha256: z.string().regex(/^[0-9a-f]{64}$/) })).optional(),
  license: z.string().min(1),
  rights: z.looseObject({
    uses: z.array(useSchema),
    audience: z.enum(['private', 'public']),
    redistribution: z.enum(['none', 'in-build', 'free']),
    attribution: z.string().nullable(),
  }),
  /** Legal provenance is optional only so legacy locks parse and `gm check assets` can report a precise refusal. */
  credit: assetCreditSchema.optional(),
  meta: assetMetadataSchema.optional(),
  derived_from: z.array(lockAssetIdSchema).optional(),
  /** The curated compatibility set (style-families.json) the entry's pack belongs to, when it has one. */
  set: z.string().min(1).optional(),
  /** The registered provenance receipt of an agent-made output (`gm assets register --receipt`). */
  provenance: assetProvenanceRecordSchema.optional(),
  added: z.iso.date(),
});

function safeRepoPath(path: string): boolean {
  if (path.startsWith('/') || path.startsWith('\\') || /^[A-Za-z]:[\\/]/.test(path)) return false;
  const segments = path.replaceAll('\\', '/').split('/');
  return !segments.some((segment) => segment === '..' || segment === 'node_modules' || segment === '.gm');
}

/** T05 §4 `assets.lock.json`: committed, the source of truth for rights. */
export const AssetsLockSchema = z
  .looseObject({
    version: z.literal(1),
    minor: minorSchema,
    family: styleFamilyIdSchema,
    pov: povIdSchema,
    /**
     * Who may play the game. `private` is an invite-only game whose builds are served only behind login; a
     * `public` lock may not hold entries whose rights forbid redistribution. Absent means private.
     */
    audience: z.enum(['private', 'public']).optional(),
    assets: z.array(lockEntrySchema),
  })
  .superRefine((lock, ctx) => {
    let previous: string | undefined;
    for (const [index, entry] of lock.assets.entries()) {
      if (previous !== undefined && compareLockAssetIds(entry.id, previous) <= 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['assets', index, 'id'],
          message: entry.id === previous ? 'asset ids must be unique' : 'asset ids must be sorted ascending',
        });
      }
      previous = entry.id;
      if (entry.rights.redistribution === 'none' && lock.audience === 'public') {
        ctx.addIssue({
          code: 'custom',
          path: ['assets', index, 'rights', 'redistribution'],
          message: `${entry.id}: redistribution none cannot enter a public game's lock (audience public)`,
        });
      }
      if (entry.source === 'library' && entry.id.startsWith('t3:')) {
        ctx.addIssue({
          code: 'custom',
          path: ['assets', index, 'source'],
          message: 'tier-3 assets live in the blob store or the repo, not the library',
        });
      }
      if (!safeRepoPath(entry.path)) {
        ctx.addIssue({
          code: 'custom',
          path: ['assets', index, 'path'],
          message: 'path must be relative, inside the repo, and outside node_modules and .gm',
        });
      }
      for (const [fileIndex, file] of (entry.files ?? []).entries()) {
        if (!safeRepoPath(file.path)) {
          ctx.addIssue({
            code: 'custom',
            path: ['assets', index, 'files', fileIndex, 'path'],
            message: 'path must be relative, inside the repo, and outside node_modules and .gm',
          });
        }
      }
    }
  });
export const assetsLockSchema = AssetsLockSchema;
export type AssetsLock = z.infer<typeof AssetsLockSchema>;
export type LockEntry = AssetsLock['assets'][number];

export const assetsSchemas = {
  'assets.v1': assetManifestSchema,
  'assets-lock.v1': assetsLockSchema,
  'cache-plan.v1': cachePlanSchema,
} satisfies Record<'assets.v1' | 'assets-lock.v1' | 'cache-plan.v1', z.ZodType>;

/**
 * The kinds New Game lists in each of its steps. The catalogue's index saves the counts of these lists; after a change here,
 * a list reads every asset until the index is built again.
 */
export const NEW_GAME_KINDS = {
  visual: ['sprite', 'sheet', 'texture', 'model', 'tile', 'effect', 'ui-kit', 'tool'],
  sound: ['music', 'sfx'],
} as const;
