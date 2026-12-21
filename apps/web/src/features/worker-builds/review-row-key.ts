import type { GameCommand } from '@ogm/contracts';
import type { WorkerReview } from './useWorkerReviews';
import type { ConversationReviewEntry } from './ConversationReviewRows';

export const commandReviewKey = (command: GameCommand) =>
  `command:${command.command_id}:${command.decision_id}:${command.version}`;

export const workerReviewKey = (review: WorkerReview) =>
  review.taskCommand
    ? commandReviewKey(review.taskCommand)
    : review.kind === 'standalone-preview'
      ? `preview:${review.preview.buildId}`
      : `round:${review.round.id}`;

export function reviewRowKey(entry: ConversationReviewEntry) {
  if (entry.kind === 'message') return `message:${entry.key}`;
  if (entry.kind === 'command') return commandReviewKey(entry.item);
  if (entry.kind === 'review') return workerReviewKey(entry.item);
  if (entry.kind === 'recent-answer') return `${entry.item.kind}:${entry.item.id}`;
  if (entry.kind === 'answered-round') return `round:${entry.item.id}`;
  if (entry.kind === 'changed-preview') return `preview:${entry.item.id}`;
  return entry.reviewKey ?? `answered:${entry.item.id}`;
}

export function isOpenReview(entry: ConversationReviewEntry) {
  return entry.kind === 'review' || (entry.kind === 'command' && !entry.hidden);
}
