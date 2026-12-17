import type { CommandReviewEntry, GameCommand } from '@ogm/contracts';
import { matchesLedger } from './decision-choice';
import { commandSource } from './review-command';
import { decisionIdentity, sameDecision, withSending } from './useHistorySending';
import type { SentReview, SessionAnsweredCommand } from './useAnsweredReviews';

export type CommandSnapshot = { previousLedgerIds?: string[]; review: SentReview };

export function snapshotHistoryCommand(
  snapshots: Map<string, CommandSnapshot>,
  scope: string,
  command: GameCommand,
  review: SentReview,
  ledger: readonly CommandReviewEntry[] | undefined,
) {
  snapshots.set(JSON.stringify([scope, ...decisionIdentity(command)]), {
    previousLedgerIds: ledger?.filter((entry) => entry.decision_id === command.decision_id).map((entry) => entry.id),
    review,
  });
}

export function completedHistoryCommand(
  command: GameCommand,
  gameId: string,
  review: SentReview,
  pending: boolean,
  previousLedgerIds?: string[],
): SessionAnsweredCommand {
  return {
    command: { ...command, game_id: gameId, game_title: '' },
    review,
    at: new Date().toISOString(),
    ...(pending ? { localChoice: true, awaitingLedger: true } : {}),
    ...(previousLedgerIds ? { previousLedgerIds } : {}),
  };
}

export function addCompletedAnswers(answers: SessionAnsweredCommand[], completed: readonly SessionAnsweredCommand[]) {
  for (const answer of completed)
    if (
      !answers.some(
        ({ command }) =>
          commandSource(command) === commandSource(answer.command) && sameDecision(command, answer.command),
      )
    )
      answers.push(answer);
}

function hasSessionCommand(answers: readonly SessionAnsweredCommand[], item: GameCommand, gameId: string): boolean {
  return answers.some(
    ({ command }) =>
      commandSource(command) === gameId &&
      command.ticket === item.ticket &&
      command.job_id === item.job_id &&
      command.command_id === item.command_id &&
      sameDecision(command, item),
  );
}

function hasNewLedgerCommand(
  item: GameCommand,
  sending: readonly GameCommand[],
  snapshot: CommandSnapshot | undefined,
  answered: readonly CommandReviewEntry[],
  gameId: string,
): boolean {
  return Boolean(
    sending.some((held) => sameDecision(held, item)) &&
    snapshot?.previousLedgerIds !== undefined &&
    answered.some(
      (entry) =>
        !snapshot.previousLedgerIds!.includes(entry.id) &&
        matchesLedger(entry, { command: { ...item, game_id: gameId, game_title: '' }, review: snapshot.review }),
    ),
  );
}

export function commandHistoryEntries({
  commands,
  sending,
  answers,
  snapshots,
  ledger,
  gameId,
  ticket,
  jobId,
  scope,
}: {
  commands: readonly GameCommand[];
  sending: readonly GameCommand[];
  answers: readonly SessionAnsweredCommand[];
  snapshots: ReadonlyMap<string, CommandSnapshot>;
  ledger: readonly CommandReviewEntry[];
  gameId: string;
  ticket: string;
  jobId?: string;
  scope: string;
}) {
  return withSending(commands, sending)
    .filter(
      (item) =>
        (item.ticket === ticket || (!item.ticket && !!jobId && item.job_id === jobId)) &&
        (sending.some((held) => sameDecision(held, item)) || !hasSessionCommand(answers, item, gameId)),
    )
    .map((item) => ({
      kind: 'command' as const,
      at: item.opened_at,
      item,
      hidden:
        hasSessionCommand(answers, item, gameId) ||
        hasNewLedgerCommand(
          item,
          sending,
          snapshots.get(JSON.stringify([scope, ...decisionIdentity(item)])),
          ledger,
          gameId,
        ),
      sending: sending.some((held) => sameDecision(held, item)),
    }));
}
