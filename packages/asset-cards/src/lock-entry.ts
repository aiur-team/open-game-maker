import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { readFile, realpath, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

import { lockAssetIdSchema, type AssetMetadata, type LockEntry } from '@ogm/contracts/assets';
import { assetCreditSchema, type AssetCredit } from '@ogm/contracts/credits';

import { ATLAS_PACK } from './atlas-identity.js';
import { packOf, setFor } from './families.js';
import { licenseFor } from './licenses.js';
import type { CardIndex, ResolvedCard } from './types.js';

/*
 * The library lock entry `gm assets use` writes, shared so the API can lock a catalogue asset the editor picker set
 * without running gm (#2341): sources and sha256 from the extracted pack, rights from the card, credit from the card
 * or its pack manifest.
 */

export type LockRights = LockEntry['rights'];
export type LibrarySourceFile = { path: string; absolute: string; sha256: string };
export type LockEntryRefusal = {
  code: 'rights';
  rule: 'unknown-id' | 'missing-file' | 'missing-license-metadata' | 'needs-in-game' | 'quarantined' | 'rejected';
  id: string;
  detail: string;
};

export function collectionParts(id: string): { tier: string; slug: string; version: string } {
  const match = /^(t[123]):([^/@]+)\/.*@([^@]+)$/.exec(id);
  if (!match) throw new Error(`asset ${id} has no versioned collection id`);
  return { tier: match[1]!, slug: match[2]!, version: match[3]! };
}

/** The extracted folder of an asset's pack inside the library. */
export function libraryRoot(assetsRoot: string, id: string, collection?: ResolvedCard): string {
  const { slug, version } = collectionParts(id);
  const fromManifest = collection?.collection_info?.pack_manifest?.replace(/^assets-local\//, '');
  const candidates = [
    ...(fromManifest ? [join(assetsRoot, dirname(fromManifest), version, 'extracted')] : []),
    join(assetsRoot, 'packs', slug, version, 'extracted'),
    join(assetsRoot, 'inspiration', slug, version, 'extracted'),
    join(assetsRoot, 'sets', slug, version, 'extracted'),
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? candidates[0]!;
}

export function rightsForCard(card: ResolvedCard, collections: Record<string, ResolvedCard>): LockRights {
  const declared = card.rights ?? (card.collection === undefined ? undefined : collections[card.collection]?.rights);
  return {
    uses: [...card.resolved.rights.uses],
    audience: card.resolved.rights.audience,
    redistribution: card.resolved.rights.redistribution,
    attribution: declared?.attribution ?? null,
  };
}

/** The card's measured metadata a game reads from its lock entry, or undefined when it has none. */
export function lockMetadataFor(card: ResolvedCard): AssetMetadata | undefined {
  const meta: AssetMetadata = {
    ...(card.sprite === undefined ? {} : { sprite: card.sprite }),
    ...(card.rig === undefined ? {} : { rig: card.rig }),
    ...(card.kit === undefined ? {} : { kit: card.kit }),
    ...(card.geometry === undefined ? {} : { geometry: card.geometry }),
    ...(card.generation === undefined ? {} : { generation: card.generation }),
    ...(card.generated === undefined ? {} : { generated: card.generated }),
  };
  return Object.keys(meta).length === 0 ? undefined : meta;
}

/** Everything but where the bytes are: the card's identity, rights, credit, metadata and set. */
export function lockEntryFor(options: {
  card: ResolvedCard;
  collections: Record<string, ResolvedCard>;
  located: Pick<LockEntry, 'path' | 'sha256' | 'source' | 'files'>;
  previous?: Pick<LockEntry, 'sha256' | 'derived_from'> | undefined;
  credit: AssetCredit;
  added: string;
}): LockEntry {
  const { card, located, previous } = options;
  const meta = lockMetadataFor(card);
  const pack = packOf(card.id);
  const set = pack === undefined ? undefined : setFor(pack)?.id;
  const priorSources = previous?.sha256 === located.sha256 ? (previous.derived_from ?? []) : [];
  const currentSources = (card.related ?? []).flatMap(({ rel, id }) =>
    rel === 'derived-from' && lockAssetIdSchema.safeParse(id).success ? [id] : [],
  );
  const derivedFrom = [...new Set([...priorSources, ...currentSources])];
  return {
    id: card.id,
    ...located,
    license: card.resolved.license,
    rights: rightsForCard(card, options.collections),
    credit: options.credit,
    ...(meta === undefined ? {} : { meta }),
    ...(derivedFrom.length === 0 ? {} : { derived_from: derivedFrom }),
    ...(set === undefined ? {} : { set }),
    added: options.added,
  };
}

async function sha256File(path: string): Promise<string> {
  const hash = createHash('sha256');
  await new Promise<void>((done, fail) => {
    const stream = createReadStream(path);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', fail);
    stream.on('end', done);
  });
  return hash.digest('hex');
}

/** The real path of a regular file inside `root`, or null when it is missing or escapes it through a link. */
async function containedFile(root: string, path: string): Promise<string | null> {
  try {
    const [realRoot, realFile] = await Promise.all([realpath(root), realpath(resolve(root, path))]);
    const local = relative(realRoot, realFile);
    if (local === '' || isAbsolute(local) || local === '..' || local.startsWith(`..${sep}`)) return null;
    return (await stat(realFile)).isFile() ? realFile : null;
  } catch {
    return null;
  }
}

/** The card's primary file first, then its textures and companions, each located and hashed in the library. */
export async function librarySources(
  assetsRoot: string,
  card: ResolvedCard,
  collection: ResolvedCard,
): Promise<{ files: LibrarySourceFile[]; refusal?: LockEntryRefusal }> {
  const sourceFiles = card.source?.files.filter(
    (file) =>
      file.role === undefined || file.role === 'primary' || file.role === 'texture' || file.role === 'companion',
  );
  const primary = sourceFiles?.find((file) => file.role === 'primary') ?? sourceFiles?.[0];
  if (!primary || !card.kind) {
    return {
      files: [],
      refusal: { code: 'rights', rule: 'missing-file', id: card.id, detail: 'card has no primary source file' },
    };
  }
  const root = libraryRoot(assetsRoot, card.id, collection);
  const files: LibrarySourceFile[] = [];
  for (const sourceFile of [primary, ...(sourceFiles ?? []).filter((file) => file !== primary)]) {
    const realSource = await containedFile(root, sourceFile.path);
    if (realSource === null) {
      return {
        files: [],
        refusal: {
          code: 'rights',
          rule: 'missing-file',
          id: card.id,
          detail: `source file ${sourceFile.path} is missing or escapes the extracted collection`,
        },
      };
    }
    files.push({ path: sourceFile.path, absolute: realSource, sha256: await sha256File(realSource) });
  }
  return { files };
}

type CreditFields = {
  license?: unknown;
  license_source?: unknown;
  licenseSource?: unknown;
  attribution?: unknown;
  source?: unknown;
};

const invalidPackDocument = Symbol('invalid pack document');

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function creditSource(value: unknown): AssetCredit['source'] | null {
  if (typeof value === 'string' && value.trim() !== '') {
    const trimmed = value.trim();
    return /^https?:\/\//.test(trimmed) ? { label: trimmed, url: trimmed } : { label: trimmed };
  }
  const input = record(value);
  if (input === null) return null;
  const label = [input.label, input.vendor, input.drop, input.url].find(
    (candidate): candidate is string => typeof candidate === 'string' && candidate.trim() !== '',
  );
  if (label === undefined) return null;
  const url = typeof input.url === 'string' && input.url.trim() !== '' ? input.url.trim() : undefined;
  return { label: label.trim(), ...(url === undefined ? {} : { url }) };
}

function normalizeCredit(
  value: unknown,
  pack: string,
  title: string,
  expectedLicense: string,
): { credit?: AssetCredit; detail?: string } {
  const fields = record(value) as CreditFields | null;
  const licenseSource = fields?.license_source ?? fields?.licenseSource;
  const normalizedSource = creditSource(fields?.source);
  const missing = [
    ...(typeof fields?.license === 'string' && fields.license.trim() !== '' ? [] : ['license']),
    ...(typeof licenseSource === 'string' && licenseSource.trim() !== '' ? [] : ['license_source']),
    ...(typeof fields?.attribution === 'string' && fields.attribution.trim() !== '' ? [] : ['attribution']),
    ...(normalizedSource === null ? ['source'] : []),
  ];
  if (missing.length > 0) return { detail: `credit metadata is missing ${missing.join(', ')}` };
  const declaredLicense = (fields!.license as string).trim();
  const canonicalLicense = licenseFor(declaredLicense)?.id ?? declaredLicense;
  const canonicalExpected = licenseFor(expectedLicense)?.id ?? expectedLicense;
  if (canonicalLicense !== canonicalExpected) {
    return { detail: `credit metadata license ${declaredLicense} differs from ${expectedLicense}` };
  }
  const parsed = assetCreditSchema.safeParse({
    pack,
    title,
    licenseSource: (licenseSource as string).trim(),
    attribution: (fields!.attribution as string).trim(),
    source: normalizedSource,
  });
  return parsed.success
    ? { credit: parsed.data }
    : { detail: `credit metadata is invalid: ${parsed.error.issues[0]?.message}` };
}

async function packDocument(assetsRoot: string, slug: string): Promise<unknown | null | typeof invalidPackDocument> {
  try {
    return JSON.parse(await readFile(join(assetsRoot, 'packs', slug, 'pack.json'), 'utf8')) as unknown;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    return invalidPackDocument;
  }
}

function cardCreditFields(card: ResolvedCard, collection: ResolvedCard): CreditFields {
  const declared = card.rights ?? collection.rights;
  const license = card.license ?? collection.license;
  const licenseSource = declared?.basis.find((basis) => basis.type === 'license' && basis.ref)?.ref;
  const attribution = declared?.attribution ?? declared?.basis.find((basis) => basis.type === 'license')?.attribution;
  const vendor = collection.collection_info?.vendor;
  return {
    license,
    license_source: licenseSource,
    attribution: attribution === null ? 'none required' : attribution,
    source: vendor === undefined ? undefined : { label: vendor },
  };
}

function withCardFallback(pack: unknown, card: CreditFields): unknown {
  const fields = record(pack) as CreditFields | null;
  if (fields === null) return pack;
  const fallback = (value: unknown, alternate: unknown): unknown =>
    value == null || (typeof value === 'string' && value.trim() === '') ? alternate : value;
  const licenseSource = fallback(fields.license_source, fields.licenseSource);
  return {
    license: fallback(fields.license, card.license),
    license_source: fallback(licenseSource, fallback(card.license_source, card.licenseSource)),
    attribution: fallback(fields.attribution, card.attribution),
    source: fallback(fields.source, card.source),
  };
}

/** Resolve explicit legal metadata from the asset card, collection card, or its pack manifest. */
export async function creditForCard(
  assetsRoot: string,
  card: ResolvedCard,
  collection: ResolvedCard,
): Promise<{ credit?: AssetCredit; detail?: string }> {
  const { slug } = collectionParts(card.id);
  const pack = await packDocument(assetsRoot, slug);
  const cardFields = cardCreditFields(card, collection);
  const value = pack === null ? cardFields : withCardFallback(pack, cardFields);
  return normalizeCredit(value, slug, collection.title, card.resolved.license);
}

/**
 * A library-referenced lock entry for one catalogue id, as `gm assets use <id>` writes it, or why it cannot be one.
 * Atlas rows are refused: they must be materialized into the repo first, which only gm does.
 */
export async function libraryLockEntry(
  assetsRoot: string,
  index: Pick<CardIndex, 'cards' | 'collections'>,
  id: string,
  added: string,
): Promise<{ entry: LockEntry } | { refusal: LockEntryRefusal }> {
  const refuse = (rule: LockEntryRefusal['rule'], detail: string) => ({
    refusal: { code: 'rights' as const, rule, id, detail },
  });
  const card = index.cards.find((candidate) => candidate.id === id);
  if (!card || card.card_type !== 'asset') return refuse('unknown-id', 'asset is not present in the current index');
  if (packOf(card.id) === ATLAS_PACK) return refuse('unknown-id', 'Atlas rows are vendored by gm assets use');
  if (card.status === 'quarantined') return refuse('quarantined', 'card status is quarantined');
  if (card.status === 'rejected') return refuse('rejected', 'card status is rejected');
  if (!card.resolved.rights.uses.includes('in-game')) {
    return refuse('needs-in-game', 'effective rights do not allow this in-game use');
  }
  const collection = card.collection === undefined ? undefined : index.collections[card.collection];
  if (!collection) return refuse('unknown-id', 'asset collection is not present in the index');
  const metadata = await creditForCard(assetsRoot, card, collection);
  if (metadata.credit === undefined) {
    return refuse('missing-license-metadata', metadata.detail ?? 'card and pack.json have no credit metadata');
  }
  const sources = await librarySources(assetsRoot, card, collection);
  if (sources.refusal) return { refusal: sources.refusal };
  const [primary, ...companions] = sources.files.map((file) => ({ path: file.path, sha256: file.sha256 }));
  return {
    entry: lockEntryFor({
      card,
      collections: index.collections,
      located: {
        path: primary!.path,
        sha256: primary!.sha256,
        source: 'library',
        ...(companions.length === 0 ? {} : { files: companions }),
      },
      credit: metadata.credit,
      added,
    }),
  };
}
