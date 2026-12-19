import type { TaskIdentity } from '@ogm/contracts/browser';
import { commandPath, type ReviewCommand } from './review-command';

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
