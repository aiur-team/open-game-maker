import type { CommandReviewEntry } from '@ogm/contracts/browser';
import type { Round } from '../../routes/review/RoundReviews';
import type { TaskContext } from './taskScopes';
import { ledgerChoice, ledgerSummary, matchesLedger, pairLedgerAnswers } from '../worker-builds/decision-choice';
import { commandSource } from '../worker-builds/review-command';
import type { SessionAnsweredCommand } from '../worker-builds/useAnsweredReviews';

export type TaskHistoryItem = {
  id: string;
  title: string;
  summary: string;
  choice?: string;
  at: string;
  decisionId?: string;
  saved?: SessionAnsweredCommand;
};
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
  sessionAnswers: readonly SessionAnsweredCommand[] = [],
): TaskHistoryItem[] {
  if (!context || (!context.ticket && !context.jobId)) return [];
  const answered = ledger.filter(
    (entry) =>
      (context.ticket && entry.ticket === context.ticket) ||
      (!entry.ticket && context.jobId && entry.job_id === context.jobId),
  );
  const scopedAnswers = sessionAnswers
    .filter(({ command }) =>
      Boolean(
        commandSource(command) === context.gameId &&
        ((context.ticket && command.ticket === context.ticket) ||
          (!command.ticket && context.jobId && command.job_id === context.jobId)),
      ),
    )
    .map((item) => {
      const matching = answered.filter((entry) => matchesLedger(entry, item));
      return item.command.version > 1 && matching.length > 0 && item.previousLedgerIds === undefined
        ? { ...item, localChoice: true }
        : item;
    });
  const matches = pairLedgerAnswers(answered, scopedAnswers);
  const paired = new Set(matches.values());
  // AppTaskScopes shows `Round n · age` for answers too: take n from the review round that asked the decision.
  const answeredRound = (decisionId: string) => {
    const round = rounds.find((item) => item.decisionIds?.includes(decisionId))?.round;
    return round ? `Round ${round}` : undefined;
  };
  const items: TaskHistoryItem[] = [
    ...scopedAnswers
      .filter((item) => item.review?.choice && !paired.has(item))
      .map((saved) => ({
        id: `session:${saved.command.decision_id}:${saved.command.version}`,
        decisionId: saved.command.decision_id,
        title: saved.command.question || saved.command.title,
        choice: saved.review!.choice,
        summary: saved.review!.notes ?? '',
        at: saved.at ?? saved.command.opened_at,
        saved,
      })),
    ...answered.map((entry) => ({
      id: `answer:${entry.id}`,
      decisionId: entry.decision_id,
      title: entry.question || entry.title,
      choice:
        matches.get(entry.id)?.review?.choice ??
        (scopedAnswers.some(
          (item) =>
            item.localChoice &&
            !item.previousLedgerIds?.includes(entry.id) &&
            matchesLedger(entry, item) &&
            !item.review?.likes.includes(entry.option_id ?? ''),
        )
          ? undefined
          : ledgerChoice(entry)),
      summary: [answeredRound(entry.decision_id), ledgerSummary(entry)].filter(Boolean).join(' · '),
      at: entry.at,
      saved: matches.get(entry.id),
    })),
    ...rounds
      .filter((round) => round.verdict || round.superseded)
      // A round without its own verdict shows once: as the ledger answer that answered it.
      .filter(
        (round) =>
          (round.verdict && round.verdict !== 'dismissed') ||
          !answered.some((entry) => round.decisionIds?.includes(entry.decision_id)),
      )
      .map((round) => ({
        id: `round:${round.id}`,
        title: round.question || 'Review this round',
        choice: round.verdict && round.verdict !== 'dismissed' ? verdict(round) : undefined,
        summary: [
          !round.verdict || round.verdict === 'dismissed' ? verdict(round) : undefined,
          round.round ? `Round ${round.round}` : undefined,
        ]
          .filter(Boolean)
          .join(' · '),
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
