import type { GameCommand } from '@ogm/contracts';
import type { WorkerReview } from './useWorkerReviews';
import type { ConversationReviewEntry } from './ConversationReviewRows';

export const commandReviewKey = (command: GameCommand) =>
  `command:${command.command_id}:${command.decision_id}:${command.version}`;

const unversioned = (key?: string) => key?.replace(/^(command:.*):\d+$/u, '$1');
/** A newer version of a decision is still the request the creator opened. */
export const sameRequestKey = (key: string | undefined, other: string) => unversioned(key) === unversioned(other);

/** A round's or build's own key, which it has until its decision loads. */
export const ownReviewKey = (review: WorkerReview) =>
  review.kind === 'standalone-preview' ? `preview:${review.preview.buildId}` : `round:${review.round.id}`;

export const workerReviewKey = (review: WorkerReview) =>
  review.taskCommand ? commandReviewKey(review.taskCommand) : ownReviewKey(review);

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
