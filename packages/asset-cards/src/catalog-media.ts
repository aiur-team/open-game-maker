import type { ResolvedCard } from './types.js';

/** Named media slots; URLs are issued by the catalogue API and never expose disk paths. */
export type CatalogMediaRole =
  'thumb' | 'sheet' | 'waveform' | 'clip' | 'phone' | 'specimen' | 'diorama' | 'loop' | 'source';
export type CatalogMedia = Partial<Record<CatalogMediaRole, string>>;

const PREVIEW_ROLES = ['thumb', 'sheet', 'waveform', 'clip', 'phone', 'specimen', 'diorama', 'loop'] as const;

/** The card contract's relative `bucketKey` format. */
export function isPreviewKey(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9/._-]*$/u.test(value) && !/(^|\/)\.\.?(\/|$)/u.test(value);
}

/** Construct API references only for media named by a card; absence means no preview is available. */
export function catalogMedia(card: ResolvedCard, prefix = '/api/catalog'): CatalogMedia {
  return catalogMediaRefs(
    card.id,
    card.resolved.rights.uses.length ? (card.previews ?? {}) : {},
    card.resolved.rights.uses.includes('in-game') && !!card.source?.files.some((file) => file.role === 'primary'),
    prefix,
  );
}

export function catalogMediaRefs(
  id: string,
  previews: Partial<Record<Exclude<CatalogMediaRole, 'source'>, string>>,
  hasSource: boolean,
  prefix = '/api/catalog',
): CatalogMedia {
  const result: CatalogMedia = {};
  for (const role of PREVIEW_ROLES) if (previews[role]) result[role] = catalogMediaUrl(id, role, prefix);
  if (hasSource) result.source = catalogMediaUrl(id, 'source', prefix);
  return result;
}

/** One media slot's API reference. */
export function catalogMediaUrl(id: string, role: CatalogMediaRole, prefix = '/api/catalog'): string {
  // join copies into one flat string; a template literal keeps a tree of concatenation nodes alive per URL (#2133).
  return [prefix, '/assets/', encodeURIComponent(id), '/media/', role].join('');
}
