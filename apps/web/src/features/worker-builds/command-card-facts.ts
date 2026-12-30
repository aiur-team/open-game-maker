import { mediaKindOf, withoutLinks } from '../commands-inbox/review';
import { letter, type ReviewCardDraft, type ReviewCardItem } from './review-card-model';
import type { ReviewCommand } from './review-command';
import { isOriginal, matrixRows } from './review-matrix-rows';
import type { SentReview } from './useAnsweredReviews';

type Option = ReviewCommand['options'][number];

/** A Command's options in the order that its card shows them. */
export function orderedOptions({ options }: ReviewCommand): Option[] {
  return (
    matrixRows(options)?.flatMap((row) =>
      row.cells.map((cell) => options.find((option) => option.id === cell.optionId)!),
    ) ?? options
  );
}

/** What a row needs of an option, without the game that its card can play. */
export function optionFacts(option: Option, index: number) {
  const media = option.media;
  const kind = media ? mediaKindOf(media) : undefined;
  return {
    id: option.id,
    label: withoutLinks(option.label) || `Option ${letter(index)}`,
    image: kind === 'image' ? media?.url : media?.poster,
    video: kind === 'video' ? media?.url : undefined,
    audio: option.audio?.url ?? (kind === 'audio' ? media?.url : undefined),
    audioClips: option.audioClips?.map((clip) => clip.url),
    original: isOriginal(option),
  } satisfies ReviewCardItem;
}

export function commandCardDraft(answer: SentReview): ReviewCardDraft {
  const votes = answer.votes ?? {
    ...Object.fromEntries(answer.likes.map((id) => [id, 'up' as const])),
    ...Object.fromEntries(
      answer.dislikes.map(({ option_id, reason }) => [
        option_id,
        reason?.startsWith('Needs changes') ? ('changes' as const) : ('down' as const),
      ]),
    ),
  };
  const notes = {
    ...Object.fromEntries((answer.liked_notes ?? []).map(({ option_id, reason }) => [option_id, reason])),
    ...Object.fromEntries(answer.dislikes.flatMap(({ option_id, reason }) => (reason ? [[option_id, reason]] : []))),
  };
  return { votes, notes, note: answer.notes ?? '', again: answer.reReview ?? false };
}
