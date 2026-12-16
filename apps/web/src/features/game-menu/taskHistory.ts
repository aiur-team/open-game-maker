import type { CommandReviewEntry } from '@ogm/contracts/browser';
import type { Round } from '../../routes/review/RoundReviews';
import type { TaskContext } from './taskScopes';

export type TaskHistoryItem = { id: string; title: string; summary: string; at: string };
export type PreviewChange = { id: string; postedAt: string; sha: string };

function verdict(round: Round): string {
  return round.verdict === 'approved'
    ? 'Approved'
    : round.verdict === 'needs_work'
      ? 'Needs work'
      : round.verdict === 'kill'
        ? 'Stopped'
        : round.verdict === 'dismissed'
          ? 'Dismissed'
          : 'Superseded';
}

export function taskHistory(
  context: TaskContext | undefined,
  rounds: readonly Round[],
  ledger: readonly CommandReviewEntry[],
  changes: readonly PreviewChange[],
): TaskHistoryItem[] {
  if (!context || (!context.ticket && !context.jobId)) return [];
  const answered = ledger.filter(
    (entry) =>
      (context.ticket && entry.ticket === context.ticket) ||
      (!entry.ticket && context.jobId && entry.job_id === context.jobId),
  );
  const items: TaskHistoryItem[] = [
    ...answered.map((entry) => ({
      id: `answer:${entry.id}`,
      title: entry.question || entry.title,
      summary:
        [
          ...entry.likes.map((item) => `Liked ${item.label}`),
          ...entry.dislikes.map((item) => `Disliked ${item.label}${item.reason ? `: ${item.reason}` : ''}`),
          ...(entry.notes ? [entry.notes] : []),
        ].join(' · ') || `Picked ${entry.option_id}`,
      at: entry.at,
    })),
    ...rounds
      .filter(
        (round) =>
          (round.verdict || round.superseded) &&
          !round.decisionIds?.some((id) => answered.some((entry) => entry.decision_id === id)),
      )
      .map((round) => ({
        id: `round:${round.id}`,
        title: round.question || 'Review this round',
        summary: `${verdict(round)}${round.round ? ` · Round ${round.round}` : ''}`,
        at: round.verdictAt || round.postedAt || '',
      })),
    ...changes.map((item) => ({
      id: `preview:${item.id}`,
      title: context.title || `Ticket ${context.ticket}`,
      summary: 'Changed per notes',
      at: item.postedAt,
    })),
  ];
  return items.sort((a, b) => b.at.localeCompare(a.at));
}
