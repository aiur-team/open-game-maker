import { lstat, readFile, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative } from 'node:path';

import { effectiveRights, rightsAgree, validateCardRights } from '@ogm/contracts';
import { z } from 'zod';

import { catalogKind } from './catalog-kind.js';
import { clipMedia } from './catalog-clip-media.js';
import { sourceMedia } from './catalog-source-media.js';
import { catalogMediaRefs, isPreviewKey, type CatalogMediaRole } from './catalog-media.js';
import { rememberRecoveredTaxonomy } from './catalog-taxonomy.js';
import { taxonomyCardContext, taxonomyCardView } from './taxonomy-card.js';
import { addCatalogCounts, registerRecoveredSearch, type CatalogAsset, type CatalogIndex } from './catalog.js';
import { POV_IDS, STYLE_FAMILY_IDS } from './families.js';
import { intersectRights } from './resolve.js';
import type { CardIndex, Rights } from './types.js';

const path = z
  .string()
  .min(1)
  .refine((value) => !value.startsWith('/') && !value.includes('\\') && !value.split('/').includes('..'));
const previewFields = z.object({
  thumb: path.optional(),
  sheet: path.optional(),
  waveform: path.optional(),
  clip: path.optional(),
  specimen: path.optional(),
  diorama: path.optional(),
  loop: path.optional(),
});
const preview = previewFields.optional();
const toolPreviewKey = z.custom<string>(isPreviewKey).optional().catch(undefined);
const toolPreview = z
  .object({
    thumb: toolPreviewKey,
    sheet: toolPreviewKey,
    waveform: toolPreviewKey,
    clip: toolPreviewKey,
    specimen: toolPreviewKey,
    diorama: toolPreviewKey,
    loop: toolPreviewKey,
  })
  .optional()
  .catch(undefined);
const status = z.enum(['draft', 'measured', 'tagged', 'reviewed', 'quarantined', 'rejected']);
const tags = z
  .array(z.string().regex(/^[a-z][a-z0-9-]{0,39}$/u))
  .max(128)
  .optional()
  .catch(undefined);
const cameras = z
  .array(z.enum(['isometric', 'top-down', 'third-person', 'first-person', 'side']))
  .optional()
  .catch(undefined);
const describe = z
  .object({
    style_family: z.enum([...STYLE_FAMILY_IDS, 'photoreal', 'any']).optional(),
    set: z
      .string()
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u)
      .optional()
      .catch(undefined),
    pov_fit: z.array(z.enum(POV_IDS)).optional().catch(undefined),
    objects: tags,
    roles: tags,
    keywords: tags,
    genre: tags,
    moods: tags,
  })
  .optional();
const font = z.object({
  family: z.string(),
  style: z.string(),
  weight: z.number().optional(),
  weight_range: z.tuple([z.number(), z.number()]).optional(),
  italic: z.boolean().optional(),
  categories: z
    .array(z.enum(['pixel', 'handwritten', 'serif', 'sans', 'display', 'monospace', 'blackletter', 'condensed']))
    .optional(),
  glyph_ranges: z.array(
    z.enum(['basic-latin', 'latin-1', 'latin-ext-a', 'latin-ext-b', 'greek', 'cyrillic', 'symbols', 'cjk']),
  ),
  glyph_count: z.number().optional(),
  monospace: z.boolean().optional(),
  pixel_font_px: z.number().nullable().optional(),
  formats: z.array(z.enum(['ttf', 'otf', 'woff', 'woff2', 'bmfont'])),
});
const cardSchema = z.object({
  id: z.string(),
  title: z.string().min(1),
  card_type: z.literal('asset'),
  status,
  kind: z.string(),
  subkind: z.string().optional(),
  collection: z.string(),
  describe,
  style_family: z.string().max(80).optional().catch(undefined),
  cameras,
  provenance: z
    .object({
      '*': z.object({ tool: z.string().max(120).optional() }).optional(),
      sprite: z.object({ by: z.string().optional(), locked: z.boolean().optional() }).optional(),
      'sprite.drawn_view': z.object({ by: z.string().optional(), locked: z.boolean().optional() }).optional(),
    })
    .optional()
    .catch(undefined),
  rights: z.unknown().optional(),
  license: z.string().optional(),
  previews: z.unknown().optional(),
  source: z
    .object({
      files: z.array(
        z.object({
          path,
          role: z.string(),
          sha256: z
            .string()
            .regex(/^sha256:[a-f0-9]{64}$/u)
            .optional()
            .catch(undefined),
        }),
      ),
    })
    .optional(),
  generation: z.object({ method: z.literal('ai') }).optional(),
  tool: z
    .object({
      capabilities: z.array(z.string()).optional().catch(undefined),
      // Absent styles are allowed. Malformed styles leave compatibility unknown.
      styles: z
        .array(z.enum([...STYLE_FAMILY_IDS, 'any']))
        .nullable()
        .default([])
        .catch(null),
      runtime: z.array(z.string()).optional().catch(undefined),
      packs: z.array(z.string()).optional().catch(undefined),
      integration: z.object({ npm: z.string().optional() }).optional().catch(undefined),
      note: z.string().optional().catch(undefined),
    })
    .optional()
    .catch(undefined),
  rig: z.object({ rig_id: z.string().optional() }).optional().catch(undefined),
  audio: z.object({ duration_s: z.number().nonnegative() }).optional().catch(undefined),
  image: z.object({ pixel_art: z.boolean().optional() }).optional().catch(undefined),
  sprite: z
    .object({
      drawn_view: z.enum(['iso', 'topdown', 'side', 'front', 'three-quarter', 'none']).optional().catch(undefined),
      sheet: z
        .object({
          frame_w: z.number().int(),
          frame_h: z.number().int(),
          cols: z.number().int(),
          rows: z.number().int(),
          spacing_px: z.number().int().nonnegative().optional(),
          margin_px: z.number().int().nonnegative().optional(),
        })
        .optional(),
      animations: z
        .array(z.object({ name: z.string(), frames: z.array(z.number().int()), fps: z.number().optional() }))
        .optional(),
    })
    .optional()
    .catch(undefined),
  font: font.optional(),
  anim: z
    .object({
      target_rig_id: z.string().optional().catch(undefined),
      rig: z.object({ skin_mesh: z.string().optional() }).optional().catch(undefined),
      clips: z.array(
        z.object({
          name: z.string(),
          duration_s: z.number().nonnegative(),
          loop: z.boolean().optional(),
          thumb: path.optional().catch(undefined),
          canonical: z.string().optional().catch(undefined),
        }),
      ),
    })
    .optional(),
});
const collectionSchema = z.object({
  id: z.string(),
  card_type: z.literal('collection'),
  status,
  describe,
  style_family: z.string().max(80).optional().catch(undefined),
  cameras,
  rights: z.unknown(),
  license: z.string().optional(),
  generation: z.object({ method: z.literal('ai') }).optional(),
  collection_info: z
    .object({
      counts: z.record(z.string(), z.number().int().nonnegative()).optional(),
      drawn_view: z.enum(['iso', 'topdown', 'side']).optional().catch(undefined),
    })
    .optional(),
});

export type RecoveredMedia = {
  rights: Omit<Rights, 'uses'> & { uses: string[] };
  previews: Partial<Record<Exclude<CatalogMediaRole, 'source'>, string>>;
  clipThumbs?: (string | undefined)[];
  sourcePath?: string;
  sourceFiles?: string[];
};

async function readInside(root: string, file: string): Promise<string> {
  const base = await realpath(root);
  const candidate = join(base, file);
  const [info, resolved] = await Promise.all([lstat(candidate), realpath(candidate)]);
  const within = relative(base, resolved);
  if (!info.isFile() || info.isSymbolicLink() || within.startsWith('..') || isAbsolute(within)) {
    throw new Error('card path leaves library');
  }
  return readFile(resolved, 'utf8');
}

function rightsOf(value: unknown): Rights | undefined {
  const validated = validateCardRights(value);
  if (!validated.ok) return;
  try {
    const rights = effectiveRights(validated.rights.basis);
    if (!rightsAgree(validated.rights, rights)) return;
    return { uses: [...rights.uses].sort(), audience: rights.audience, redistribution: rights.redistribution };
  } catch {
    return;
  }
}

/** Recover usable fields only when unsupported metadata made a card fail full validation. Rights still use the strict schema. */
export async function recoverCatalogCards(root: string, cards: CardIndex, catalogue: CatalogIndex): Promise<void> {
  const packs = new Map(catalogue.packs.map((pack) => [pack.id, pack]));
  const known = new Set(catalogue.assets.map((asset) => asset.id));
  for (const error of cards.errors) {
    const collectionMatch = /^packs\/([a-z0-9][a-z0-9-]*)\/collection\.card\.json$/.exec(error.path);
    if (collectionMatch) {
      const pack = packs.get(collectionMatch[1]!);
      if (pack) {
        try {
          const parsed = collectionSchema.safeParse(JSON.parse(await readInside(root, error.path)));
          if (
            parsed.success &&
            parsed.data.id.startsWith(`t1:${pack.id}@`) &&
            !['quarantined', 'rejected'].includes(parsed.data.status) &&
            rightsOf(parsed.data.rights)
          ) {
            const effective = rightsOf(parsed.data.rights)!;
            const declared = validateCardRights(parsed.data.rights);
            if (!declared.ok) continue;
            pack.rights = { ...effective, attribution: declared.rights.attribution ?? null };
            const version = /@([^@/]+)$/.exec(parsed.data.id)?.[1];
            if (version && parsed.data.describe?.style_family)
              catalogue.collectionStyles.set(`${pack.id}\0${version}`, parsed.data.describe.style_family);
            pack.license = parsed.data.license ?? pack.license;
            pack.aiGenerated = parsed.data.generation?.method === 'ai';
            addCatalogCounts(pack, parsed.data.collection_info?.counts ?? {});
          }
        } catch {
          /* A malformed collection contributes no unverified counts. */
        }
      }
      continue;
    }
    const match = /^packs\/([a-z0-9][a-z0-9-]*)\/cards\/(.+\.card\.json)$/.exec(error.path);
    if (!match || match[2]!.split('/').includes('..')) continue;
    const pack = packs.get(match[1]!);
    if (!pack) continue;
    try {
      const [input, parentInput] = await Promise.all([
        readInside(root, error.path),
        readInside(root, join('packs', pack.id, 'collection.card.json')),
      ]);
      const raw: unknown = JSON.parse(input);
      if (
        raw &&
        typeof raw === 'object' &&
        'kind' in raw &&
        typeof raw.kind === 'string' &&
        catalogKind(raw.kind) === 'tool'
      ) {
        catalogue.toolRecoveryInputs.push(error.path);
      }
      const parsed = cardSchema.safeParse(raw);
      const parent = collectionSchema.safeParse(JSON.parse(parentInput));
      if (!parsed.success || !parent.success) continue;
      const card = parsed.data;
      if (
        !card.id.startsWith(`t1:${pack.id}/`) ||
        card.collection !== parent.data.id ||
        !parent.data.id.startsWith(`t1:${pack.id}@`) ||
        known.has(card.id)
      )
        continue;
      if (['quarantined', 'rejected'].includes(card.status) || ['quarantined', 'rejected'].includes(parent.data.status))
        continue;
      const parentRights = rightsOf(parent.data.rights);
      const own = card.rights === undefined ? undefined : rightsOf(card.rights);
      if (!parentRights || (card.rights !== undefined && !own)) continue;
      const effective = own ? intersectRights(parentRights, own) : parentRights;
      const declared = validateCardRights(card.rights ?? parent.data.rights);
      if (!declared.ok) continue;
      const rights = { ...effective, attribution: declared.rights.attribution ?? null };
      const kind = catalogKind(card.kind, card.subkind);
      const version = /@([^@/]+)$/.exec(card.id)?.[1];
      if (!kind || !version || version === '.' || version === '..') continue;
      const primary = card.source?.files.find((file) => file.role === 'primary');
      const sourcePath = primary ? join('packs', pack.id, version, 'extracted', primary.path) : undefined;
      const parsedPreviews = (kind === 'tool' ? toolPreview : preview).safeParse(card.previews);
      if (!parsedPreviews.success) continue;
      const previews = parsedPreviews.data ?? {};
      const clipPreviews = clipMedia(card.id, pack.id, card.anim?.clips ?? [], rights.uses, sourcePath);
      const sourceResources = sourceMedia(card.id, sourcePath, card.source?.files ?? [], rights.uses);
      const asset: CatalogAsset = {
        id: card.id,
        title: card.title,
        kind,
        unindexed: true,
        pack: { id: pack.id, vendor: pack.vendor, title: pack.title, storeUrl: pack.storeUrl },
        license: card.license ?? parent.data.license ?? 'NOASSERTION',
        rights,
        aiGenerated: (card.generation ?? parent.data.generation)?.method === 'ai',
        style:
          card.describe?.style_family ??
          parent.data.describe?.style_family ??
          (parent.data.collection_info?.drawn_view === 'iso' ||
          card.describe?.set === 'smallscaleint' ||
          parent.data.describe?.set === 'smallscaleint'
            ? 'isometric-2d'
            : null),
        ...(kind === 'tool' && card.tool?.styles?.length ? { toolStyles: [...card.tool.styles] } : {}),
        tags: [
          ...new Set([
            ...(card.describe?.objects ?? []),
            ...(card.describe?.keywords ?? []),
            ...(card.describe?.moods ?? []),
          ]),
        ],
        previews: catalogMediaRefs(card.id, previews, !!sourcePath && rights.uses.includes('in-game')),
        usedIn: [],
        clips: clipPreviews.clips,
        ...(card.rig?.rig_id ? { rigId: card.rig.rig_id } : {}),
        ...(card.anim?.target_rig_id ? { targetRigId: card.anim.target_rig_id } : {}),
        ...(card.anim?.rig?.skin_mesh?.toLowerCase() === 'mannequin' ? { mannequin: true } : {}),
        ...(card.audio?.duration_s === undefined ? {} : { durationSeconds: card.audio.duration_s }),
        ...(sourceResources.resources.length ? { sourceResources: sourceResources.resources } : {}),
        ...(card.sprite?.sheet
          ? { sprite: { sheet: card.sprite.sheet, animations: card.sprite.animations ?? [] } }
          : {}),
        ...(card.font ? { font: card.font } : {}),
      };
      const context = taxonomyCardContext(
        {
          resolved: {
            style_family: card.describe?.style_family ?? parent.data.describe?.style_family,
            pov_fit: card.describe?.pov_fit ?? parent.data.describe?.pov_fit,
          },
          style_family: card.style_family,
          cameras: card.cameras,
        },
        parent.data,
      );
      rememberRecoveredTaxonomy(
        asset,
        {
          kind: card.kind,
          subkind: card.subkind,
          styleFamily: context.styleFamily,
          set: card.describe?.set ?? parent.data.describe?.set,
          pixelArt: card.image?.pixel_art,
          drawnView: taxonomyCardView(card, pack.id, parent.data),
          pov: context.pov,
          genres: card.describe?.genre,
          moods: card.describe?.moods,
          keywords: card.describe?.keywords,
          subjects: card.describe?.objects,
          roles: card.describe?.roles,
        },
        card.kind === 'audio' ? primary?.sha256 : undefined,
      );
      registerRecoveredSearch(
        asset,
        card.kind,
        card.status,
        [
          card.kind,
          card.subkind,
          card.font?.family,
          card.font?.style,
          ...(card.font?.categories ?? []),
          ...(card.source?.files ?? []).map((file) => file.path),
          ...(card.anim?.clips ?? []).map((clip) => clip.name),
          ...(card.tool?.capabilities ?? []),
          ...(card.tool?.styles ?? []),
          ...(card.tool?.runtime ?? []),
          ...(card.tool?.packs ?? []),
          card.tool?.integration?.npm,
          card.tool?.note,
        ].join(' '),
        kind === 'tool' ? (card.tool?.styles ?? null) : undefined,
      );
      catalogue.assets.push(asset);
      catalogue.recovered.set(card.id, {
        rights,
        previews,
        sourcePath,
        clipThumbs: clipPreviews.paths,
        sourceFiles: sourceResources.paths,
      });
      known.add(card.id);
    } catch {
      /* Invalid or missing inputs are omitted rather than widening rights. */
    }
  }
}
