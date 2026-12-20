import type { CommandReview } from '@ogm/contracts';
import { withoutLinks, mediaKindOf } from '../commands-inbox/review';
import { PlayableCard } from '../commands-inbox/playable';
import '../commands-inbox/review-deck.css';
import { MediaMeta } from './MediaMeta';
import { commandSource, type ReviewCommand } from './review-command';
import { commandChoice } from './decision-choice';
import { isOriginal, matrixRows } from './review-matrix-rows';
import { letter, type ReviewCardDraft, type ReviewCardItem } from './review-card-model';
import type { SentReview } from './useAnsweredReviews';

export function commandCardItems(command: ReviewCommand): ReviewCardItem[] {
  const options = command.options;
  const rows = matrixRows(options);
  const ordered = rows
    ? rows.flatMap((row) => row.cells.map((cell) => options.find((option) => option.id === cell.optionId)!))
    : options;
  return ordered.map((option, index) => {
    const media = option.media;
    const kind = media ? mediaKindOf(media) : undefined;
    return {
      id: option.id,
      label: withoutLinks(option.label) || `Option ${letter(index)}`,
      image: kind === 'image' ? media?.url : media?.poster,
      video: kind === 'video' ? media?.url : undefined,
      audio: option.audio?.url ?? (kind === 'audio' ? media?.url : undefined),
      audioClips: option.audioClips?.map((clip) => clip.url),
      playable: option.playable ? (
        <PlayableCard gameId={commandSource(command)} card={option} options={options} />
      ) : undefined,
      original: isOriginal(option),
      group: rows ? (option.layout?.row ?? option.label) : undefined,
      detail: option.meta ? <MediaMeta meta={option.meta} /> : undefined,
    };
  });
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
  const optionId = likes[0] ?? command.recommend ?? candidates[0]?.id ?? command.options[0]?.id ?? '';
  const choice =
    commandChoice(command, likes, optionId) ??
    (changes.length ? 'Needs changes' : dislikes.length ? 'Thumbs down' : undefined);
  return { review, optionId, choice, changeRequest: changes.length > 0 };
}
