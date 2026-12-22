import { targetSource, type ReviewCommand, type ReviewTarget } from './review-command';
import { commandKey, keyOf } from './ReviewInboxAnswers';
import type { WorkerReview } from './useWorkerReviews';

/** The queue key of what the review dialog shows. */
export function shownReviewKey(
  review: WorkerReview | undefined,
  command: ReviewCommand | undefined,
  target: ReviewTarget | undefined,
): string | undefined {
  if (review) return keyOf(review);
  if (command) return commandKey(command);
  return target && `target:${targetSource(target)}:${target.ticket}`;
}
