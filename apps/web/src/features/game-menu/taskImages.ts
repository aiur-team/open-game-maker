import { blobUrl } from '../../lib/blob-url';
import type { ReviewCard } from './model';

/** What the creator chose, or what an open request shows; without it, the agent's own newest. */
type From = 'chosen' | 'request';
export type TaskImage = { url: string; clip: boolean; from?: From; at?: string };
export type TaskMedia = {
  kind: 'image' | 'video' | 'audio';
  blobId: string;
  capturedAt?: string | null;
  from?: From;
};

export function latestTaskImage(media: readonly TaskMedia[]): TaskImage | undefined {
  const images = media.filter((item) => item.kind !== 'audio' && blobUrl(item.blobId));
  const dated = images.filter((item) => Number.isFinite(Date.parse(item.capturedAt ?? '')));
  const latest = dated.length
    ? dated.reduce((best, item) => (Date.parse(item.capturedAt!) >= Date.parse(best.capturedAt!) ? item : best))
    : images.at(-1);
  const url = blobUrl(latest?.blobId);
  if (!url || !latest) return undefined;
  const { kind, from, capturedAt } = latest;
  return { url, clip: kind === 'video', ...(from && { from, at: capturedAt ?? undefined }) };
}

const askedAt = (card: ReviewCard) =>
  Date.parse(
    ('review' in card
      ? card.review.kind === 'round' && card.review.round.postedAt
      : 'command' in card && card.command.opened_at) || '',
  ) || 0;

/**
 * The still that stands for a task in a list (issue 3758): what the creator chose, until a later request shows one; what
 * an open request shows; the newest its agent took. The server knows a game's rounds, the requests here also Commands.
 */
export function taskStill(work: TaskImage | undefined, requests: readonly ReviewCard[]): string | undefined {
  const asked = requests
    .filter(({ image, imageKind }) => image && imageKind !== 'clip')
    .reduce<ReviewCard | undefined>((best, card) => (best && askedAt(best) >= askedAt(card) ? best : card), undefined);
  const own = work && !work.clip ? work : undefined;
  if (own?.from && !(asked && askedAt(asked) > (Date.parse(own.at ?? '') || 0))) return own.url;
  return asked?.image ?? own?.url;
}

/** A request shows what it asks about, so that two of one task differ. Without a picture it shows the task's newest. */
export const taskImageForCard = (card: ReviewCard, work?: TaskImage): TaskImage | undefined =>
  card.image ? { url: card.image, clip: card.imageKind === 'clip' } : work;
