import { blobUrl } from '../../lib/blob-url';
import type { ReviewCard } from './model';

export type TaskImage = { url: string; clip: boolean; at?: string };
export type TaskMedia = { kind: 'image' | 'video' | 'audio'; blobId: string; capturedAt?: string | null };

export function latestTaskImage(media: readonly TaskMedia[]): TaskImage | undefined {
  const images = media.filter((item) => item.kind !== 'audio' && blobUrl(item.blobId));
  const dated = images.filter((item) => Number.isFinite(Date.parse(item.capturedAt ?? '')));
  const latest = dated.length
    ? dated.reduce((best, item) => (Date.parse(item.capturedAt!) >= Date.parse(best.capturedAt!) ? item : best))
    : images.at(-1);
  const url = blobUrl(latest?.blobId);
  return url && latest
    ? { url, clip: latest.kind === 'video', ...(latest.capturedAt ? { at: latest.capturedAt } : {}) }
    : undefined;
}

export function taskImageForCard(card: ReviewCard, work?: TaskImage): TaskImage | undefined {
  const review = card.image ? { url: card.image, clip: card.imageKind === 'clip', at: card.imageAt } : undefined;
  if (!work || !review) return work ?? review;
  const workAt = Date.parse(work.at ?? '');
  const reviewAt = Date.parse(review.at ?? '');
  if (Number.isFinite(workAt) && Number.isFinite(reviewAt)) return workAt > reviewAt ? work : review;
  return Number.isFinite(reviewAt) && !Number.isFinite(workAt) ? review : work;
}
