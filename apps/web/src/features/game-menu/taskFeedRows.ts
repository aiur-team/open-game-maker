import type { CreatorCommand, QuestionSession, TaskIdentity, TaskItem } from '@ogm/contracts/browser';
import { commandSource, isRoundVerdictCommand, type ReviewCommand } from '../worker-builds/review-command';
import { taskCardGame } from './taskScopes';
import type { ReviewCard } from './model';
import type { WorkerReview } from '../worker-builds/useWorkerReviews';

export type TaskQuestion = CreatorCommand & {
  taskQuestionSession?: QuestionSession;
  taskIdentity?: TaskIdentity;
  taskRound?: number;
};

const matches = (key: string, initial: string) => key === initial || key.endsWith(`:${initial}`);
export function taskCardMatches(card: ReviewCard, initial: string): boolean {
  return (
    matches(card.key, initial) ||
    Boolean(
      'review' in card &&
      card.review.taskCommand &&
      matches(`${card.review.gameId}:${card.review.taskCommand.decision_id}`, initial),
    ) ||
    Boolean(
      'review' in card &&
      card.review.kind !== 'standalone-preview' &&
      matches(`${card.review.gameId}:${card.review.kind}:${card.review.round.id}`, initial),
    ) ||
    ('review' in card && card.review.kind !== 'round' && card.review.preview.buildId === initial) ||
    Boolean(
      'command' in card &&
      card.command.review_round_id &&
      matches(`${commandSource(card.command)}:${card.command.review_round_id}`, initial),
    )
  );
}
/** A request's key changes once its round, its build or its decision has loaded; what it asks about doesn't. */
export function sameRequest(card: ReviewCard, other: ReviewCard): boolean {
  const { review, command } = { review: undefined, command: undefined, ...other };
  const ids = [
    other.key,
    review?.taskCommand?.decision_id,
    review && review.kind !== 'standalone-preview' ? review.round.id : undefined,
    review && review.kind !== 'round' ? review.preview.buildId : undefined,
    command?.review_round_id,
  ];
  return taskCardGame(card) === taskCardGame(other) && ids.some((id) => id && taskCardMatches(card, id));
}
export function taskDecisionMatches(command: CreatorCommand, initial: string): boolean {
  return (
    matches(`${command.game_id}:${command.decision_id}`, initial) ||
    Boolean(command.review_round_id && matches(`${command.game_id}:${command.review_round_id}`, initial))
  );
}

export function taskFeedRows(
  tasks: readonly TaskItem[],
  availableReviews: readonly WorkerReview[] = [],
): {
  reviews: WorkerReview[];
  commands: ReviewCommand[];
  decisions: TaskQuestion[];
} {
  const reviews: WorkerReview[] = [];
  const commands: ReviewCommand[] = [];
  const decisions: TaskQuestion[] = [];
  for (const task of tasks) {
    if (task.identity.source === 'core') {
      const command = {
        ...task.command,
        source: 'core' as const,
        taskIdentity: task.identity,
        ...(task.identity.daemon === 'pc' ? { daemon: 'pc' as const } : {}),
      };
      commands.push(command);
      continue;
    }
    const { game_id: gameId, ticket } = task.identity;
    const command: TaskQuestion = {
      ...task.command,
      taskIdentity: task.identity,
      game_id: gameId,
      game_title: task.game_title!,
      ...(task.question_session ? { taskQuestionSession: task.question_session } : {}),
    };
    const linked = availableReviews.find(
      (review) =>
        review.kind !== 'standalone-preview' &&
        review.gameId === gameId &&
        review.round.id === command.review_round_id &&
        review.round.ticket === ticket,
    );
    const round = linked && 'round' in linked ? linked.round : undefined;
    if (linked && !round?.superseded && isRoundVerdictCommand(command)) {
      reviews.push({ ...linked, taskCommand: command });
      continue;
    }
    if (round?.round) command.taskRound = round.round;
    if (command.text_only) decisions.push(command);
    else commands.push(command);
  }
  return { reviews, commands, decisions };
}

export function taskQuestionSession(command: CreatorCommand): QuestionSession | undefined {
  return (command as TaskQuestion).taskQuestionSession;
}
