import type { ResolvedCard } from '@ogm/asset-cards';
import type { BlobHash, BlobStore } from '@ogm/blob-store';

/** What `gm packs index --import-previews` (OGM-067) adds to an index entry; card files never carry it. */
type Imported = { previews?: { blob?: { thumb?: string } }; visibility?: 'private' | 'library' };
const blobHash = /^sha256:[0-9a-f]{64}$/;

/** A same-origin path only for a public collection whose imported thumb blob the store holds. */
export async function thumbnailUrl(
  blobStore: BlobStore,
  card: (ResolvedCard & Imported) | undefined,
): Promise<string | null> {
  const thumb = card?.previews?.blob?.thumb;
  if (!card || !thumb || !blobHash.test(thumb)) return null;
  if (card.visibility === 'private' || card.resolved.rights.audience !== 'public') return null;
  return (await blobStore.head(thumb as BlobHash)) ? `/blobs/sha256/${thumb.slice(7)}` : null;
}
