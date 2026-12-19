import type { CreatorCommand, QuestionSession, TaskIdentity, TaskItem } from '@ogm/contracts/browser';
import { commandSource, type ReviewCommand } from '../worker-builds/review-command';
import type { TaskContext } from './taskScopes';
import type { ReviewCard } from './model';
import type { WorkerReview } from '../worker-builds/useWorkerReviews';

export type TaskQuestion = CreatorCommand & { taskQuestionSession?: QuestionSession; taskIdentity?: TaskIdentity };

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
    Boolean(
      'command' in card &&
      card.command.review_round_id &&
      matches(`${commandSource(card.command)}:${card.command.review_round_id}`, initial),
    )
  );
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
    const round =
      command.options.length === 2 &&
      command.options.some((option) => option.id === 'approved') &&
      command.options.some((option) => option.id === 'needs_work')
        ? availableReviews.find(
            (review) =>
              review.kind !== 'standalone-preview' &&
              review.gameId === gameId &&
              review.round.id === command.review_round_id &&
              review.round.ticket === ticket &&
              !review.round.superseded,
          )
        : undefined;
    if (round) {
      reviews.push({ ...round, taskCommand: command });
      continue;
    }
    if (command.text_only) decisions.push(command);
    else commands.push(command);
  }
  return { reviews, commands, decisions };
}

export function taskQuestionSession(command: CreatorCommand): QuestionSession | undefined {
  return (command as TaskQuestion).taskQuestionSession;
}

export function openTaskDecision(
  command: CreatorCommand,
  onQuestions: (session: QuestionSession) => void,
  onContext: ((context: TaskContext) => void) | undefined,
  onDecision: (command: CreatorCommand, scopedKeys?: readonly string[]) => void,
  scopedKeys: readonly string[],
): void {
  const session = taskQuestionSession(command);
  if (session) return onQuestions(session);
  onContext?.({
    gameId: command.game_id,
    ...(command.ticket ? { ticket: command.ticket } : {}),
    ...(command.job_id ? { jobId: command.job_id } : {}),
    title: command.title,
  });
  onDecision(command, scopedKeys);
}
