import type { CommandReview } from '@ogm/contracts';
import { PlayableCard } from '../commands-inbox/playable';
import '../commands-inbox/review-deck.css';
import { MediaMeta } from './MediaMeta';
import { slicePlayedIn, type ReviewCommand } from './review-command';
import { commandChoice } from './decision-choice';
import { isOriginal, matrixRows } from './review-matrix-rows';
import { optionFacts, orderedOptions } from './command-card-facts';
import type { ReviewCardDraft, ReviewCardItem } from './review-card-model';

export function commandCardItems(command: ReviewCommand): ReviewCardItem[] {
  const options = command.options;
  const slices = options.filter((option) => slicePlayedIn(command, option) !== undefined);
  const rows = matrixRows(options);
  return orderedOptions(command).map((option, index) => ({
    ...optionFacts(option, index),
    /* A choice that can't be played here has only its picture and its name (#5035). */
    playable: slices.includes(option) ? (
      <PlayableCard gameOf={(slice) => slicePlayedIn(command, slice)!} card={option} options={slices} />
    ) : undefined,
    group: rows ? (option.layout?.row ?? option.label) : undefined,
    detail: option.meta ? <MediaMeta meta={option.meta} /> : undefined,
  }));
}

/** The current answer transport supports likes/dislikes and a round-level change request.
 * Keep the explicit per-item verdict in the local answer and mark change reasons on the legacy transport.
 */
export function commandCardAnswer(command: ReviewCommand, draft: ReviewCardDraft) {
  const candidates = command.options.filter((option) => !isOriginal(option));
  const likes = candidates.filter(({ id }) => draft.votes[id] === 'up').map(({ id }) => id);
  const changes = candidates.filter(({ id }) => draft.votes[id] === 'changes');
  const dislikes = candidates
    .filter(({ id }) => draft.votes[id] === 'down' || draft.votes[id] === 'changes')
    .map(({ id }) => {
      const note = draft.notes[id]?.trim();
      const reason =
        draft.votes[id] === 'changes' ? ['Needs changes', note].filter(Boolean).join(': ').slice(0, 1000) : note;
      return { option_id: id, ...(reason ? { reason } : {}) };
    });
  const liked_notes = likes.flatMap((option_id) => {
    const reason = draft.notes[option_id]?.trim();
    return reason ? [{ option_id, reason }] : [];
  });
  const withoutVote = candidates.flatMap(({ id, label }) =>
    !draft.votes[id] && draft.notes[id]?.trim() ? [`${label}: ${draft.notes[id]!.trim()}`] : [],
  );
  const notes = [draft.note.trim(), ...withoutVote].filter(Boolean).join('\n').slice(0, 2000);
  const review: CommandReview = {
    likes,
    dislikes,
    ...(liked_notes.length ? { liked_notes } : {}),
    ...(notes ? { notes } : {}),
    ...(draft.again || notes || (likes.length > 0 && liked_notes.length > 0) || dislikes.length
      ? { reReview: draft.again }
      : {}),
  };
  // Without a like nothing was picked, so there is no option to name.
  const optionId = likes[0];
  const choice =
    commandChoice(command, likes, optionId) ??
    (changes.length ? 'Needs changes' : dislikes.length ? 'Thumbs down' : undefined);
  return { review, optionId, choice, changeRequest: changes.length > 0 };
}
