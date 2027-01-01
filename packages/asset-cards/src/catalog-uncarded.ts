import { lstat, readFile, readdir, realpath } from 'node:fs/promises';
import { basename, extname, isAbsolute, join, relative } from 'node:path';

import { z } from 'zod';
import { measureFont } from '@ogm/asset-measure/font';

import { ATLAS_PACK } from './atlas.js';
import { sourceFileKind, type CatalogKind } from './catalog-kind.js';
import { isUnclaimedFile, unclaimedDirectories } from './catalog-ownership.js';
import { fileHash, flat, isImage, mediaOf, UncardedSource, type UncardedPack } from './catalog-uncarded-media.js';
import { rememberUncardedTaxonomy } from './catalog-uncarded-taxonomy.js';
import { registerSearchText, type CatalogAsset, type CatalogIndex, type CatalogPackInput } from './catalog.js';
import { packOf } from './families.js';
import type { CardIndex, ResolvedCard, Rights } from './types.js';
import { NO_USAGE } from './used-in.js';

const usageSchema = z.object({
  uses: z.array(z.string()),
  audience: z.enum(['private', 'public']),
  redistribution: z.enum(['none', 'in-build', 'free']),
  attribution: z.string().nullable().optional(),
});
/** Shared by every file-only asset: hundreds of thousands of per-file empty arrays cost tens of MB (#2133). */
const NONE: never[] = Object.freeze([]) as never[];
/** A standalone copy: path.relative returns a slice that keeps the whole absolute path alive (#2133). */
const own = (text: string) => Buffer.from(text, 'utf8').toString('utf8');

const generationSchema = z.object({ method: z.string() });
const manifestSchema = z.object({
  usage_rights: usageSchema.optional(),
  generation: generationSchema.optional(),
  ai_generated: z.boolean().optional(),
  versions: z.record(
    z.string(),
    z.object({
      usage_rights: usageSchema.optional(),
      generation: generationSchema.optional(),
      ai_generated: z.boolean().optional(),
    }),
  ),
});

/** The catalogue's missing cards still have pack manifests and files. Index their supported files without copying them. */
export async function indexUncardedPacks(
  root: string,
  inputs: readonly CatalogPackInput[],
  catalogue: CatalogIndex,
  index: CardIndex,
): Promise<void> {
  const base = await realpath(root);
  const byId = new Map(catalogue.packs.map((pack) => [pack.id, pack]));
  const cardsByPack = new Map<string, ResolvedCard[]>();
  const assetCounts = new Map<string, Partial<Record<CatalogKind, number>>>();
  let processed = 0;
  for (const asset of catalogue.assets) {
    if (++processed % 128 === 0) await new Promise<void>((resolve) => setImmediate(resolve));
    if (asset.cardType === 'collection' || !asset.kind) continue;
    const counts = assetCounts.get(asset.pack.id) ?? {};
    counts[asset.kind] = (counts[asset.kind] ?? 0) + 1;
    assetCounts.set(asset.pack.id, counts);
  }
  const inputsByPack = new Map<string, number>();
  const errorsByPack = new Set<string>();
  for (const path of index.inputs ?? []) {
    if (++processed % 128 === 0) await new Promise<void>((resolve) => setImmediate(resolve));
    const id = /^packs\/([^/]+)\/cards\//.exec(path)?.[1];
    if (id) inputsByPack.set(id, (inputsByPack.get(id) ?? 0) + 1);
  }
  for (const error of index.errors) {
    if (++processed % 128 === 0) await new Promise<void>((resolve) => setImmediate(resolve));
    const id = /^packs\/([^/]+)\/cards\//.exec(error.path)?.[1] ?? /^t1:([^/]+)\//.exec(error.path)?.[1];
    if (id) errorsByPack.add(id);
  }
  for (const card of index.cards) {
    if (++processed % 128 === 0) await new Promise<void>((resolve) => setImmediate(resolve));
    if (card.card_type !== 'asset') continue;
    const id = packOf(card.id);
    if (id) {
      const cards = cardsByPack.get(id) ?? [];
      cards.push(card);
      cardsByPack.set(id, cards);
    }
  }
  const pending = inputs.filter(
    (pack) =>
      pack.id !== ATLAS_PACK &&
      !errorsByPack.has(pack.id) &&
      (inputsByPack.get(pack.id) ?? 0) === (cardsByPack.get(pack.id)?.length ?? 0) &&
      (!(pack.asset_cards && pack.asset_cards > 0) || (inputsByPack.get(pack.id) ?? 0) > 0) &&
      /^[a-z0-9][a-z0-9-]*$/.test(pack.id) &&
      !!pack.version &&
      /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(pack.version),
  );
  catalogue.uncardedRoots = pending.map((pack) => join('packs', pack.id, pack.version!, 'extracted'));
  let next = 0;
  const worker = async () => {
    while (next < pending.length) {
      const input = pending[next++]!;
      const pack = byId.get(input.id);
      if (!pack || !input.version) continue;
      if (input.card && !pack.rights) continue;
      try {
        const packRoot = join(base, 'packs', input.id);
        const manifestPath = join(packRoot, 'pack.json');
        const extracted = join(packRoot, input.version, 'extracted');
        const [manifestFile, extractedPath, packPath, manifestInfo, directoryInfo, packInfo] = await Promise.all([
          realpath(manifestPath),
          realpath(extracted),
          realpath(packRoot),
          lstat(manifestPath),
          lstat(extracted),
          lstat(packRoot),
        ]);
        const inside = (candidate: string) => {
          const part = relative(base, candidate);
          return !isAbsolute(part) && part !== '..' && !part.startsWith('../');
        };
        if (
          !packInfo.isDirectory() ||
          packInfo.isSymbolicLink() ||
          packPath !== packRoot ||
          !manifestInfo.isFile() ||
          manifestInfo.isSymbolicLink() ||
          manifestFile !== manifestPath ||
          !directoryInfo.isDirectory() ||
          directoryInfo.isSymbolicLink() ||
          extractedPath !== extracted ||
          !inside(manifestFile) ||
          !inside(extractedPath)
        )
          continue;
        const parsed = manifestSchema.safeParse(JSON.parse(await readFile(manifestFile, 'utf8')));
        if (!parsed.success || !parsed.data.versions[input.version]) continue;
        const declared = parsed.data.versions[input.version]?.usage_rights ?? parsed.data.usage_rights;
        if (!pack.rights && !declared) continue;
        {
          const version = parsed.data.versions[input.version];
          pack.aiGenerated ||=
            parsed.data.ai_generated === true ||
            parsed.data.generation?.method === 'ai' ||
            version?.ai_generated === true ||
            version?.generation?.method === 'ai';
        }
        const rights: Omit<Rights, 'uses'> & { uses: string[]; attribution: string | null } = pack.rights
          ? {
              uses: declared ? pack.rights.uses.filter((use) => declared.uses.includes(use)) : pack.rights.uses,
              audience: declared?.audience === 'private' ? 'private' : pack.rights.audience,
              redistribution:
                declared &&
                ['none', 'in-build', 'free'].indexOf(declared.redistribution) <
                  ['none', 'in-build', 'free'].indexOf(pack.rights.redistribution)
                  ? declared.redistribution
                  : pack.rights.redistribution,
              attribution:
                [pack.rights.attribution, declared?.attribution]
                  .filter((value, at, values): value is string => !!value && values.indexOf(value) === at)
                  .join('; ') || null,
            }
          : {
              uses: [...new Set(declared!.uses)],
              audience: declared!.audience,
              redistribution: declared!.redistribution,
              attribution: declared!.attribution ?? null,
            };
        pack.rights = rights;
        // id and version passed the regexes above, so joining with '/' equals path.join.
        const shared: UncardedPack = {
          extracted: flat('packs/', input.id, '/', input.version, '/extracted/'),
          rights,
          inGame: rights.uses.includes('in-game'),
          thumbnails: flat('packs/', input.id, '/thumbnails/'),
          drawn: new Set(await readdir(join(packRoot, 'thumbnails')).catch(() => [])),
        };
        const discovered: Partial<Record<CatalogKind, number>> = {};
        const packSummary = { id: pack.id, vendor: pack.vendor, title: pack.title, storeUrl: pack.storeUrl };
        const entries = await readdir(extractedPath, { recursive: true, withFileTypes: true });
        async function* files(): AsyncIterable<string> {
          for (const entry of entries) {
            if (++processed % 128 === 0) await new Promise<void>((resolve) => setImmediate(resolve));
            if (entry.isFile()) yield relative(extractedPath, join(entry.parentPath, entry.name));
          }
        }
        const owned = await unclaimedDirectories(packRoot, input.version, cardsByPack.get(input.id) ?? [], files());
        if (!owned) continue;
        for (const entry of entries) {
          if (++processed % 128 === 0) await new Promise<void>((resolve) => setImmediate(resolve));
          if (!entry.isFile()) continue;
          const file = join(entry.parentPath, entry.name);
          const local = relative(extractedPath, file);
          if (
            !local ||
            isAbsolute(local) ||
            local === '..' ||
            local.startsWith('../') ||
            !isUnclaimedFile(local, owned)
          )
            continue;
          const kind = sourceFileKind(local, input);
          if (!kind) continue;
          let font: Awaited<ReturnType<typeof measureFont>> | undefined;
          if (kind === 'font' && rights.uses.includes('in-game')) {
            try {
              const [info, resolved] = await Promise.all([lstat(file), realpath(file)]);
              const insideExtracted = relative(extractedPath, resolved);
              if (
                !info.isFile() ||
                info.isSymbolicLink() ||
                isAbsolute(insideExtracted) ||
                insideExtracted.startsWith('..')
              )
                continue;
              font = await measureFont(resolved);
            } catch {
              // An unreadable font has no trustworthy family or style to offer in the picker.
              continue;
            }
          }
          const hash = fileHash(local);
          const id = flat('t1:', input.id, '/file-', hash, '@', input.version);
          const title =
            Array.from(basename(local, extname(local)))
              .filter((character) => {
                const code = character.codePointAt(0)!;
                return !(
                  code < 32 ||
                  (code >= 127 && code <= 159) ||
                  code === 0x061c ||
                  code === 0x200e ||
                  code === 0x200f ||
                  (code >= 0x202a && code <= 0x202e) ||
                  (code >= 0x2066 && code <= 0x2069)
                );
              })
              .join('')
              .replaceAll(/[_-]+/g, ' ')
              .trim() || id;
          const asset: CatalogAsset = {
            id,
            title,
            kind,
            unindexed: true,
            pack: packSummary,
            license: pack.license,
            rights,
            aiGenerated: pack.aiGenerated,
            style: catalogue.collectionStyles.get(`${input.id}\0${input.version}`) ?? null,
            tags: NONE,
            previews: mediaOf(id, shared, isImage(local) || shared.drawn.has(`file-${hash}.png`)),
            usedIn: NO_USAGE,
            clips: NONE,
            ...(font ? { font } : {}),
          };
          rememberUncardedTaxonomy(asset, local, index.collections[`t1:${input.id}@${input.version}`]);
          registerSearchText(asset, [local, font?.family, font?.style, ...(font?.categories ?? [])].join(' '));
          catalogue.assets.push(asset);
          // `local` is relative() output inside the extracted tree, so prefix + local equals the old joined path.
          catalogue.recovered.set(id, new UncardedSource(shared, own(local)));
          discovered[kind] = (discovered[kind] ?? 0) + 1;
        }
        for (const [kind, count] of Object.entries(discovered)) {
          const key = kind as CatalogKind;
          pack.counts[key] = Math.max(pack.counts[key] ?? 0, (assetCounts.get(input.id)?.[key] ?? 0) + count);
        }
      } catch {
        /* Missing, unreadable, or unverified packs stay visible without exposing their files. */
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, pending.length) }, worker));
}
