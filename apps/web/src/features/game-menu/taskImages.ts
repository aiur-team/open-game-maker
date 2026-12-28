import { blobUrl } from '../../lib/blob-url';
import type { ReviewCard } from './model';

export type TaskImage = { url: string; clip: boolean };
export type TaskMedia = { kind: 'image' | 'video' | 'audio'; blobId: string; capturedAt?: string | null };

export function latestTaskImage(media: readonly TaskMedia[]): TaskImage | undefined {
  const images = media.filter((item) => item.kind !== 'audio' && blobUrl(item.blobId));
  const dated = images.filter((item) => Number.isFinite(Date.parse(item.capturedAt ?? '')));
  const latest = dated.length
    ? dated.reduce((best, item) => (Date.parse(item.capturedAt!) >= Date.parse(best.capturedAt!) ? item : best))
    : images.at(-1);
  const url = blobUrl(latest?.blobId);
  return url && latest ? { url, clip: latest.kind === 'video' } : undefined;
}

/** A request shows what it asks about, so that two of one task differ. Without a picture it shows the task's newest. */
export const taskImageForCard = (card: ReviewCard, work?: TaskImage): TaskImage | undefined =>
  card.image ? { url: card.image, clip: card.imageKind === 'clip' } : work;
