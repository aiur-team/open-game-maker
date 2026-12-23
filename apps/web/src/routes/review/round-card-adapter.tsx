import { blobUrl } from '../../lib/blob-url';
import type { ReviewVerdict } from '../../components/glass/GlassReviewCard';
import {
  reviewOutcome,
  type ReviewCardDraft,
  type ReviewCardItem,
} from '../../features/worker-builds/review-card-model';
import type { Round } from './RoundReviews';
import { MediaMeta } from '../../features/worker-builds/MediaMeta';

export function roundCardItems(media: readonly Round['media'][number][]): ReviewCardItem[] {
  return media.map((item, index) => {
    const url = item.id ? blobUrl(item.id) : item.url;
    return {
      id: String(index),
      ...(media.some(({ role }) => role === 'target') ? { group: 'Original and candidate' } : {}),
      label: item.role === 'target' ? 'Concept target' : `Option ${String.fromCharCode(65 + index)}`,
      ...(item.kind === 'still' ? { image: url } : item.kind === 'clip' ? { video: url } : { audio: url }),
      ...(item.role === 'target' ? { original: true } : {}),
      ...(item.meta ? { detail: <MediaMeta meta={item.meta} /> } : {}),
    };
  });
}

const VOTE = { up: 'Thumbs up', down: 'Thumbs down', changes: 'Needs changes' } as const;
const SAYS = { approved: 'up', kill: 'down', needs_work: 'changes' } as const;
export const OUTCOME_CHOICE = { up: 'Approved', down: 'Thumbs down', changes: 'Needs changes' } as const;

/**
 * Legacy rounds store one verdict for all their pictures, so the note says what each picture got whenever the verdict
 * alone doesn't. A thumbs down is never "needs changes" (Kevin 2026-12-20): that version never ships and isn't
 * reworked. It ends the round only when it is all the creator said and the request offers that as an answer.
 */
export function legacyRoundAnswer(
  draft: ReviewCardDraft,
  items: readonly ReviewCardItem[],
  options: readonly { id: string }[] = [],
) {
  const pictures = items.filter(({ original }) => !original);
  const all = (vote: ReviewVerdict) => pictures.every(({ id }) => draft.votes[id] === vote);
  const outcome = reviewOutcome(draft) ?? 'changes';
  const stops = outcome === 'down' && all('down') && !draft.again && options.some(({ id }) => id === 'kill');
  const verdict = outcome === 'up' ? 'approved' : stops ? 'kill' : 'needs_work';
  const typed = [draft.note, ...Object.values(draft.notes)].some((note) => note.trim());
  // The server turns an approval with a note into a change request, so a plain one must not carry words.
  const plain = all(SAYS[verdict]) && !(verdict === 'approved' && typed);
  const itemNotes = items.flatMap((item) => {
    const vote = draft.votes[item.id];
    const words = [!plain && vote && VOTE[vote], draft.notes[item.id]?.trim()].filter(Boolean);
    return words.length ? [`${item.label}: ${words.join(' · ')}`] : [];
  });
  return {
    verdict,
    outcome,
    note: [draft.note.trim(), ...itemNotes].filter(Boolean).join('\n'),
    reReview: draft.again,
  } as const;
}
