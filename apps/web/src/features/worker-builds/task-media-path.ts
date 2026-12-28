import type { TaskIdentity } from '@ogm/contracts/browser';
import {
  commandPath,
  commandSource,
  targetPath,
  hasReviewMedia,
  type ReviewCommand,
  type ReviewTarget,
} from './review-command';

import type { WorkerReview } from './useWorkerReviews';

type TaskCommand = { decision_id: string; version: number; taskIdentity?: TaskIdentity };

function withTask(path: string, command?: TaskCommand): string {
  const identity = command?.taskIdentity;
  if (!identity) return path;
  const query = new URLSearchParams({
    task_repo: identity.repo,
    task_daemon: identity.daemon,
    task_ticket: identity.ticket,
    task_command: identity.command_id,
    task_version: String(command.version),
  });
  return `${path}${path.includes('?') ? '&' : '?'}${query}`;
}

export function commandMediaPath(command: ReviewCommand): string {
  return withTask(commandPath(command, `/${encodeURIComponent(command.decision_id)}/missing-media`), command);
}

export function roundMediaPath(
  review: { gameId: string; round: { id: string }; taskCommand?: TaskCommand },
  build = false,
) {
  const path = `/games/${encodeURIComponent(review.gameId)}/review-rounds/${encodeURIComponent(review.round.id)}/missing-media`;
  return withTask(`${path}${build ? '?kind=build' : ''}`, review.taskCommand);
}

export function missingReviewPaths(
  pendingReviews: readonly WorkerReview[],
  pendingCommands: readonly ReviewCommand[],
  pendingTargets: readonly ReviewTarget[],
  readOnlyReviewGames: readonly string[],
) {
  return [
    ...pendingReviews.flatMap((review) =>
      !readOnlyReviewGames.includes(review.gameId) &&
      review.kind === 'round' &&
      review.round.track !== 'prototype-publish' &&
      review.round.buildId !== `live-${review.round.id}` &&
      ((!review.round.media.some((item) => item.role !== 'target') && !review.round.buildId) ||
        Boolean(review.round.buildId))
        ? [roundMediaPath(review, Boolean(review.round.buildId))]
        : [],
    ),
    ...pendingCommands.flatMap((item) =>
      readOnlyReviewGames.includes(commandSource(item)) || hasReviewMedia(item) ? [] : [commandMediaPath(item)],
    ),
    ...pendingTargets.map(targetPath),
  ];
}
