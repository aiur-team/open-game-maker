import type { CommandReviewEntry, GameCommand } from '@ogm/contracts/browser';
import { withoutLinks } from '../commands-inbox/review';
import type { SessionAnsweredCommand } from './useAnsweredReviews';
import { commandSource } from './review-command';

export function choiceLabel(choice: string): string {
  const label = choice.replace(/^Picked /u, '');
  // A change request has one name, its button's.
  return label === 'Needs work' ? 'Needs changes' : label;
}

/** A change request is not a finished thing, so its badge is not green. */
export const choiceTone = (choice: string) => (choiceLabel(choice) === 'Needs changes' ? 'wait' : 'done');

// The ledger has no decision version. Pair repeated answers in order, at most once per row.
export function pairLedgerAnswers(entries: readonly CommandReviewEntry[], answers: readonly SessionAnsweredCommand[]) {
  // A pending answer has no ledger identity yet; matching it to an older identical row could hide it.
  const remaining = answers.filter((answer) => !answer.localChoice || answer.previousLedgerIds !== undefined);
  const result = new Map<string, SessionAnsweredCommand>();
  for (const entry of [...entries].sort((a, b) => b.at.localeCompare(a.at))) {
    let index = remaining.length - 1;
    while (
      index >= 0 &&
      (commandSource(remaining[index]!.command) !== entry.game_id ||
        remaining[index]!.previousLedgerIds?.includes(entry.id) ||
        !matchesLedger(entry, remaining[index]!))
    )
      index--;
    if (index >= 0) result.set(entry.id, remaining.splice(index, 1)[0]!);
  }
  return result;
}

export function matchesLedger(entry: CommandReviewEntry, item: SessionAnsweredCommand): boolean {
  const review = item.review;
  if (
    !review ||
    entry.decision_id !== item.command.decision_id ||
    (entry.command_id && item.command.command_id && entry.command_id !== item.command.command_id) ||
    (entry.ticket ?? null) !== (item.command.ticket ?? null) ||
    (entry.job_id && item.command.job_id && entry.job_id !== item.command.job_id) ||
    (!entry.ticket && (entry.job_id ?? null) !== (item.command.job_id ?? null))
  )
    return false;
  // The game route turns a change request on a round into a needs_work review.
  if (
    review.likes.length === 0 &&
    review.dislikes.some(({ option_id }) => !['needs_work', 'kill'].includes(option_id)) &&
    item.command.options.some(({ id }) => id === 'needs_work')
  ) {
    const notes = [
      review.notes,
      ...review.dislikes.flatMap(({ option_id, reason }) =>
        reason?.trim() && !['needs_work', 'kill'].includes(option_id)
          ? [`${item.command.options.find(({ id }) => id === option_id)?.label ?? option_id}: ${reason.trim()}`]
          : [],
      ),
    ]
      .filter(Boolean)
      .join('\n');
    if (
      entry.option_id === 'needs_work' &&
      entry.likes.length === 1 &&
      entry.likes[0]?.option_id === 'needs_work' &&
      entry.dislikes.length === 0 &&
      (entry.notes ?? '') === notes
    )
      return true;
  }
  // Without a like the two sides may name different options, or none: no option was picked.
  if (review.likes.length > 0 && entry.option_id !== (review.optionId ?? review.likes[0])) return false;
  const same = (left: string[], right: string[]) =>
    left.length === right.length && left.every((id) => right.includes(id));
  return (
    (entry.notes ?? '') === (review.notes ?? '') &&
    same(
      entry.likes.map((card) => card.option_id),
      review.likes,
    ) &&
    same(
      entry.dislikes.map((card) => card.option_id),
      review.dislikes.map((card) => card.option_id),
    ) &&
    entry.dislikes.every(
      (card) =>
        (card.reason ?? '') === (review.dislikes.find((item) => item.option_id === card.option_id)?.reason ?? ''),
    ) &&
    entry.likes.every(
      (card) =>
        (card.note ?? '') === (review.liked_notes?.find((item) => item.option_id === card.option_id)?.reason ?? ''),
    ) &&
    [...entry.likes, ...entry.dislikes].every(
      (card) => item.command.options.find(({ id }) => id === card.option_id)?.label === card.label,
    )
  );
}

export function commandChoice(
  command: Pick<GameCommand, 'pick' | 'options'>,
  likes: readonly string[],
  optionId: string | undefined,
): string | undefined {
  if (optionId === undefined || !likes.includes(optionId)) return undefined;
  const ids = command.pick === 'many' ? likes : [optionId];
  return `Picked ${ids.map((id) => withoutLinks(command.options.find((option) => option.id === id)?.label ?? id)).join(', ')}`;
}

export function ledgerChoice(entry: Pick<CommandReviewEntry, 'option_id' | 'likes' | 'dislikes'>): string | undefined {
  const selected = entry.likes.find((item) => item.option_id === entry.option_id);
  if (selected) return `Picked ${withoutLinks(selected.label)}`;
  return undefined;
}

export function ledgerSummary(entry: Pick<CommandReviewEntry, 'option_id' | 'likes' | 'dislikes' | 'notes'>): string {
  const selected = entry.likes.find((item) => item.option_id === entry.option_id);
  return [
    ...entry.likes.filter((item) => item !== selected).map((item) => `Liked ${item.label}`),
    ...(selected?.note ? [selected.note] : []),
    ...entry.dislikes.map((item) => `Disliked ${item.label}${item.reason ? `: ${item.reason}` : ''}`),
    ...(entry.notes ? [entry.notes] : []),
  ].join(' · ');
}
