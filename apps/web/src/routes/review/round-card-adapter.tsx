import { blobUrl } from '../../lib/blob-url';
import type { ReviewCardDraft, ReviewCardItem } from '../../features/worker-builds/ReviewCard';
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

/** Legacy rounds store a round verdict plus the creator's notes. Keep the item feedback in that note. */
export function legacyRoundAnswer(draft: ReviewCardDraft, items: readonly ReviewCardItem[]) {
  const votes = Object.values(draft.votes);
  const verdict =
    votes.includes('changes') ||
    (!votes.length && (draft.note.trim() || Object.values(draft.notes).some((note) => note.trim())))
      ? 'needs_work'
      : votes.includes('up')
        ? 'approved'
        : 'kill';
  const itemNotes = items.flatMap((item) => {
    const vote = draft.votes[item.id];
    const note = draft.notes[item.id]?.trim();
    if (!note && (items.filter(({ original }) => !original).length === 1 || !vote)) return [];
    return [
      `${item.label}: ${[vote === 'up' ? 'Thumbs up' : vote === 'down' ? 'Thumbs down' : vote === 'changes' ? 'Needs changes' : '', note].filter(Boolean).join(' · ')}`,
    ];
  });
  return {
    verdict,
    note: [draft.note.trim(), ...itemNotes].filter(Boolean).join('\n'),
    reReview: draft.again,
  } as const;
}
