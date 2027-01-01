import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { z } from 'zod';

import { canonicalStyleFamily, type PackUseTag, type StyleShowcase } from '@ogm/contracts';

import type { CardIndex, ResolvedCard } from './types.js';

export type { StyleShowcase } from '@ogm/contracts';

/** C3 §4 `style_family` ids represented in the family registry. */
export const STYLE_FAMILY_IDS = [
  'isometric-2d',
  'pixel-art',
  'chunky-low-poly',
  'detailed-low-poly',
  'stylized-3d',
  'photoreal',
  'flat-cartoon',
  'sketch',
] as const;
export type StyleFamilyId = (typeof STYLE_FAMILY_IDS)[number];

/** C3 §4 `pov_fit` ids (SDK camera rigs). */
export const POV_IDS = ['iso', 'topdown', 'side', 'follow', 'fps', 'orbit', 'fixed'] as const;
export type PovId = (typeof POV_IDS)[number];

export const COVERAGE_KEYS = ['characters', 'environment', 'props', 'ui', 'sfx', 'music'] as const;
type CoverageKey = (typeof COVERAGE_KEYS)[number];
export type Coverage = Record<CoverageKey, boolean>;

export type StyleSetPack = { id: string; compatible_with?: string[] };
export type StyleSetTraits = {
  pixel_size?: string;
  tile_grid?: string;
  palette?: string;
  outline_style?: string;
  perspective?: string;
  polycount_band?: string;
  texture_style?: string;
  scale?: string;
  judgment: string;
};
export type StyleSetPreviews = {
  specimen: string;
  trailer?: string;
  diorama: Record<string, string>;
  loop: Record<string, string>;
};
export type StyleSet = {
  id: string;
  label: string;
  creation_choice?: boolean;
  picker_families?: StyleFamilyId[];
  /** Pre-reclassification families that a game may already have pinned to this set. */
  legacy_families?: StyleFamilyId[];
  vendors: string[];
  traits: StyleSetTraits;
  packs: StyleSetPack[];
  previews?: StyleSetPreviews;
  showcase_pack?: string;
};

export type StyleFamily = {
  id: StyleFamilyId;
  label: string;
  dimension: '2d' | '3d';
  fidelity: string;
  packs: { primary: string[]; extras: string[] };
  sets: StyleSet[];
  views: PovId[];
  license_note: string;
  coverage: Coverage;
  creation_choice: boolean;
};

/** What `GET /api/catalog/style-families` returns per family (OGM-074 renders it). */
export type StyleFamilyApi = {
  id: StyleFamilyId;
  label: string;
  dimension: '2d' | '3d';
  fidelity: string;
  views: PovId[];
  creationChoice: boolean;
  coverage: Coverage;
  packs: (CatalogPackApi & { tags: PackUseTag[] })[];
  thumbnail?: { url: string; aiGenerated: boolean };
  sets: {
    id: string;
    label: string;
    creationChoice?: boolean;
    pickerFamilies: StyleFamilyId[];
    vendors: string[];
    traits: StyleSetTraits;
    requiresPrivateRepository: boolean;
    packs: (CatalogPackApi & { tags: PackUseTag[]; compatibleWith: string[] })[];
    showcase?: StyleShowcase;
    showcasePack?: string;
  }[];
};

export type CatalogPackApi = {
  id: string;
  name: string;
  /** Where the app fetches the pack's tile; null when nothing in the pack has a picture. */
  thumbnailUrl: string | null;
  aiGenerated: boolean;
  cameras?: string[];
  settings?: string[];
};

const coverageSchema = z.strictObject(
  Object.fromEntries(COVERAGE_KEYS.map((key) => [key, z.boolean()])) as Record<CoverageKey, z.ZodBoolean>,
);

const styleSetTraitsSchema = z
  .strictObject({
    pixel_size: z.string().min(1).optional(),
    tile_grid: z.string().min(1).optional(),
    palette: z.string().min(1).optional(),
    outline_style: z.string().min(1).optional(),
    perspective: z.string().min(1).optional(),
    polycount_band: z.string().min(1).optional(),
    texture_style: z.string().min(1).optional(),
    scale: z.string().min(1).optional(),
    judgment: z.string().min(1),
  })
  .refine((traits) => Object.keys(traits).some((key) => key !== 'judgment'), {
    message: 'a set needs at least one measured trait',
  });

const previewPathSchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9/._-]*$/)
  .refine((path) => !path.split('/').some((segment) => segment === '.' || segment === '..'), {
    message: 'preview paths may not contain traversal segments',
  });
const worldPreviewSchema = z.record(z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/), previewPathSchema);
const styleSetPreviewsSchema = z
  .strictObject({
    specimen: previewPathSchema,
    trailer: previewPathSchema.optional(),
    diorama: worldPreviewSchema,
    loop: worldPreviewSchema,
  })
  .superRefine((previews, ctx) => {
    const stillWorlds = Object.keys(previews.diorama).sort();
    const loopWorlds = Object.keys(previews.loop).sort();
    if (stillWorlds.length === 0) ctx.addIssue({ code: 'custom', message: 'set previews need at least one world' });
    if (stillWorlds.join('\0') !== loopWorlds.join('\0'))
      ctx.addIssue({ code: 'custom', message: 'set still and loop previews must name the same worlds' });
  });

const styleSetSchema = z
  .strictObject({
    id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    label: z.string().min(1),
    creation_choice: z.boolean().optional(),
    picker_families: z.array(z.enum(STYLE_FAMILY_IDS)).min(1).optional(),
    legacy_families: z.array(z.enum(STYLE_FAMILY_IDS)).min(1).optional(),
    vendors: z.array(z.string().min(1)).min(1),
    traits: styleSetTraitsSchema,
    packs: z
      .array(
        z.strictObject({
          id: z.string().min(1),
          compatible_with: z.array(z.string().min(1)).min(1).optional(),
        }),
      )
      .min(1),
    previews: styleSetPreviewsSchema.optional(),
    showcase_pack: z.string().min(1).optional(),
  })
  .refine((set) => !set.showcase_pack || set.packs.some((pack) => pack.id === set.showcase_pack), {
    message: 'showcase pack must belong to the set',
    path: ['showcase_pack'],
  });

/** The approved Realistic 3D family has scenery and props but no installed characters yet. */
export const StyleFamilySchema = z
  .strictObject({
    id: z.enum(STYLE_FAMILY_IDS),
    label: z.string().min(1),
    dimension: z.enum(['2d', '3d']),
    fidelity: z.string().min(1),
    packs: z.strictObject({ primary: z.array(z.string().min(1)), extras: z.array(z.string().min(1)) }),
    sets: z.array(styleSetSchema),
    views: z.array(z.enum(POV_IDS)).min(1),
    license_note: z.string().min(1),
    coverage: coverageSchema,
    creation_choice: z.boolean(),
  })
  .refine(
    (f) =>
      !f.creation_choice ||
      ((f.coverage.characters || f.id === 'photoreal') && f.coverage.environment && f.coverage.props),
    {
      message: 'creation_choice needs environment and props coverage, plus characters outside Realistic 3D',
      path: ['creation_choice'],
    },
  );

/** The file: exactly the registered families, each once, and every pack in at most one family. */
export const StyleFamiliesSchema = z.array(StyleFamilySchema).superRefine((families, ctx) => {
  const ids = families.map((f) => f.id);
  for (const id of STYLE_FAMILY_IDS) {
    if (ids.filter((other) => other === id).length !== 1)
      ctx.addIssue({ code: 'custom', message: `${id} must appear once` });
  }
  const seen = new Map<string, string>();
  const setIds = new Set<string>();
  for (const f of families) {
    const familyPacks = [
      ...f.packs.primary,
      ...f.packs.extras,
      ...f.sets.flatMap((set) => set.packs.map((pack) => pack.id)),
    ];
    if (familyPacks.length === 0) ctx.addIssue({ code: 'custom', message: `${f.id} must name at least one pack` });
    for (const set of f.sets) {
      if (setIds.has(set.id)) ctx.addIssue({ code: 'custom', message: `set ${set.id} appears more than once` });
      setIds.add(set.id);
      if (new Set(set.vendors).size !== set.vendors.length)
        ctx.addIssue({ code: 'custom', message: `set ${set.id} repeats a vendor` });
      const measuredKeys =
        f.dimension === '2d'
          ? (['pixel_size', 'tile_grid', 'palette', 'outline_style', 'perspective'] as const)
          : (['polycount_band', 'texture_style', 'scale'] as const);
      if (!measuredKeys.some((key) => set.traits[key]))
        ctx.addIssue({ code: 'custom', message: `set ${set.id} needs a measured ${f.dimension} trait` });
    }
    for (const pack of familyPacks) {
      const owner = seen.get(pack);
      if (owner) ctx.addIssue({ code: 'custom', message: `${pack} is in both ${owner} and ${f.id}` });
      seen.set(pack, f.id);
    }
  }
  for (const f of families) {
    for (const set of f.sets) {
      for (const pack of set.packs) {
        for (const compatible of pack.compatible_with ?? []) {
          if (compatible === pack.id)
            ctx.addIssue({ code: 'custom', message: `${pack.id} cannot be compatible with itself` });
          if (!seen.has(compatible))
            ctx.addIssue({ code: 'custom', message: `${pack.id} names unknown compatible pack ${compatible}` });
        }
      }
    }
  }
});

export const FAMILIES_PATH = fileURLToPath(new URL('../data/style-families.json', import.meta.url));

let cached: StyleFamily[] | undefined;
let cachedVersion: string | undefined;
let cachedPackFamilies: Map<string, StyleFamilyId> | undefined;
let cachedLegacyFamilies: Map<string, StyleFamilyId[]> | undefined;
/** Changes whenever the curated family file is replaced or edited. */
export function styleFamiliesRevision(): string {
  const info = statSync(FAMILIES_PATH);
  return `${info.ino}:${info.size}:${info.mtimeMs}:${info.ctimeMs}`;
}

/** The curated `data/style-families.json`, validated (throws on a malformed file). */
export function loadFamilies(): StyleFamily[] {
  const version = styleFamiliesRevision();
  if (!cached || version !== cachedVersion) {
    cached = StyleFamiliesSchema.parse(JSON.parse(readFileSync(FAMILIES_PATH, 'utf8')));
    cachedVersion = version;
    cachedPackFamilies = undefined;
    cachedLegacyFamilies = undefined;
  }
  return cached;
}

/** Validate and replace the curated family file; an invalid update leaves the existing file untouched. */
export function writeFamilies(families: StyleFamily[], path = FAMILIES_PATH): void {
  const validated = StyleFamiliesSchema.parse(families);
  writeFileSync(path, `${JSON.stringify(validated, null, 2)}\n`);
  if (path === FAMILIES_PATH) {
    cached = validated;
    cachedVersion = styleFamiliesRevision();
    cachedPackFamilies = undefined;
    cachedLegacyFamilies = undefined;
  }
}

export function familyFor(packId: string): StyleFamilyId | undefined {
  return loadFamilies().find((f) => packsOfFamily(f).includes(packId))?.id;
}

/** Current pack curation supersedes historical visual family tags without rewriting library files. */
export function curatedStyleFamily(
  packId: string | undefined,
  declaredFamily: string | null | undefined,
): string | undefined {
  if (declaredFamily === 'any') return declaredFamily;
  const families = cached ?? loadFamilies();
  cachedPackFamilies ??= new Map(families.flatMap((family) => packsOfFamily(family).map((pack) => [pack, family.id])));
  return (
    (packId && cachedPackFamilies.get(packId)) || (declaredFamily ? canonicalStyleFamily(declaredFamily) : undefined)
  );
}

/** Tools retain their declared compatibility instead of inheriting their package's art style. */
export function cardStyleFamily(card: ResolvedCard): string | undefined {
  const pack = card.kind === 'tool' ? undefined : packOf(card.id);
  return curatedStyleFamily(pack, card.resolved.style_family ?? card.style_family);
}

/** A pinned legacy asset may retain its declared family after its pack was recategorized. */
export function matchesStyleFamily(
  packId: string | undefined,
  declaredFamily: string | null | undefined,
  family: string,
  pinned = false,
): boolean {
  const wanted = canonicalStyleFamily(family);
  const current = curatedStyleFamily(packId, declaredFamily);
  const families = cached ?? loadFamilies();
  cachedLegacyFamilies ??= new Map(
    families.flatMap((entry) =>
      entry.sets.flatMap((set) =>
        set.legacy_families ? set.packs.map((pack) => [pack.id, set.legacy_families!]) : [],
      ),
    ),
  );
  return (
    current === 'any' ||
    current === wanted ||
    (pinned &&
      ((declaredFamily !== null && declaredFamily !== undefined && canonicalStyleFamily(declaredFamily) === wanted) ||
        Boolean(packId && cachedLegacyFamilies.get(packId)?.some((legacy) => legacy === wanted))))
  );
}

/** All packs in a family, including packs nested in compatibility sets. */
export function packsOfFamily(family: StyleFamily): string[] {
  return [
    ...family.packs.primary,
    ...family.sets.flatMap((set) => set.packs.map((pack) => pack.id)),
    ...family.packs.extras,
  ];
}

/** The measured compatibility set containing a pack, if curation assigned one. */
export function setFor(packId: string): StyleSet | undefined {
  return loadFamilies()
    .flatMap((family) => family.sets)
    .find((set) => set.packs.some((pack) => pack.id === packId));
}

/** A lock inferred before reclassification can still use its pinned pack's measured compatibility set. */
export function styleSetForFamily(packId: string, family: string): StyleSet | undefined {
  const set = setFor(packId);
  const wanted = canonicalStyleFamily(family);
  return set && (familyFor(packId) === wanted || set.legacy_families?.includes(wanted as StyleFamilyId))
    ? set
    : undefined;
}

export function isCreationChoice(family: string): boolean {
  return loadFamilies().some((f) => f.id === family && f.creation_choice);
}

/** R55 search default: a game's cards are its family's or style-neutral (`any`). */
export function inFamily(card: ResolvedCard, family: string, pinned = false): boolean {
  const own = card.resolved.style_family ?? card.style_family;
  return (
    matchesStyleFamily(packOf(card.id), own, family, pinned) ||
    (!own && family === 'isometric-2d' && card.resolved.set === 'smallscaleint')
  );
}

/** `t1:kenney-mini-dungeon/wall@2.0` and `t1:kenney-mini-dungeon@2.0` → `kenney-mini-dungeon`. */
export function packOf(cardId: string): string | undefined {
  return /^t\d:([^/@]+)/.exec(cardId)?.[1];
}

/** Coverage key a `kind/subkind` (asset card, or a collection's counts key) satisfies, if any. */
function coverageOf(kindPath: string): CoverageKey | undefined {
  const [kind, sub] = kindPath.split('/');
  if (kind === 'ui') return 'ui';
  if (kind === 'anim') return 'characters';
  if (kind === 'texture') return 'environment';
  if (kind === 'audio') return sub === 'sfx' ? 'sfx' : sub === 'music' ? 'music' : undefined;
  if (kind === 'model') {
    if (sub === 'character' || sub === 'creature') return 'characters';
    if (sub === 'kit' || sub === 'nature' || sub === 'building') return 'environment';
    if (sub === 'prop' || sub === 'weapon' || sub === 'food' || sub === 'vehicle') return 'props';
  }
  if (kind === 'sprite') {
    if (sub === 'character') return 'characters';
    if (sub === 'tile' || sub === 'background') return 'environment';
    if (sub === 'prop' || sub === 'item') return 'props';
  }
  return undefined;
}

function kindPaths(card: ResolvedCard): string[] {
  if (card.card_type === 'asset') return card.kind ? [[card.kind, card.subkind].filter(Boolean).join('/')] : [];
  return Object.keys(card.collection_info?.counts ?? {});
}

/**
 * Measured coverage: what the cards in the family's packs hold (asset kind/subkind, a collection's `counts`
 * keys, and its curated `family_coverage`, C3 §8), in-game cards only. SFX and music from `any`-family audio count
 * for every family.
 */
export function computeCoverage(index: CardIndex, f: StyleFamily): Coverage {
  const packs = new Set(packsOfFamily(f));
  const coverage: Coverage = {
    characters: false,
    environment: false,
    props: false,
    ui: false,
    sfx: false,
    music: false,
  };
  for (const card of index.cards) {
    if (card.status === 'quarantined' || card.status === 'rejected') continue;
    if (card.collection && index.collections[card.collection]?.status === 'quarantined') continue;
    if (!card.resolved.rights.uses.includes('in-game')) continue;
    const pack = packOf(card.id);
    const ours = pack !== undefined && packs.has(pack);
    if (!ours && card.resolved.style_family !== 'any') continue;
    for (const path of kindPaths(card)) {
      const key = coverageOf(path);
      if (key && (ours || key === 'sfx' || key === 'music')) coverage[key] = true;
    }
    if (ours && card.card_type === 'collection') {
      for (const key of COVERAGE_KEYS) if (card.collection_info?.family_coverage?.[key]) coverage[key] = true;
    }
  }
  return coverage;
}
