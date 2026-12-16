import { validateCard } from '@ogm/contracts';

import { ATLAS_PACK, atlasRowId } from './atlas-identity.js';

type CardData = { hashes: string[]; atlasId?: string; manifest?: string };

function digest(value: unknown): string {
  if (typeof value !== 'string' || !/^sha256:[a-f0-9]{64}$/u.test(value)) throw new Error('invalid card source hash');
  return value.slice('sha256:'.length);
}

/** Read source hashes even from cards excluded from search; malformed source data cannot prove safety. */
export function inventoryCard(text: string, path: string): CardData {
  const value: unknown = JSON.parse(text);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid library card');
  const card = value as { id?: unknown; source?: unknown; variations?: unknown; collection_info?: unknown };
  const hashes: string[] = [];
  if (card.source !== undefined) {
    if (!card.source || typeof card.source !== 'object' || Array.isArray(card.source))
      throw new Error('invalid card source');
    const source = card.source as { files?: unknown; content_hash?: unknown };
    if (!Array.isArray(source.files)) throw new Error('invalid card source files');
    for (const file of source.files) {
      if (!file || typeof file !== 'object' || !('sha256' in file)) throw new Error('invalid card source file');
      hashes.push(digest(file.sha256));
    }
    if (source.content_hash !== undefined) hashes.push(digest(source.content_hash));
  }
  if (card.variations !== undefined) {
    if (!Array.isArray(card.variations)) throw new Error('invalid sound set variations');
    for (const variation of card.variations) {
      if (!variation || typeof variation !== 'object' || !('sha256' in variation))
        throw new Error('invalid sound set source');
      hashes.push(digest(variation.sha256));
    }
  }
  let manifest: string | undefined;
  if (card.collection_info && typeof card.collection_info === 'object' && 'hash_manifest' in card.collection_info) {
    const found = card.collection_info.hash_manifest;
    if (typeof found !== 'string') throw new Error('invalid collection hash manifest');
    manifest = found;
  }
  const validated = validateCard(value);
  const id = validated.ok ? validated.card.id : undefined;
  const atlasId = id && atlasRowId(id) !== undefined && path.startsWith(`packs/${ATLAS_PACK}/cards/`) ? id : undefined;
  return { hashes, ...(atlasId ? { atlasId } : {}), ...(manifest ? { manifest } : {}) };
}
