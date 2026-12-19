import type { CreatorCommand, MemberJob, QuestionSession } from '@ogm/contracts/browser';
import type { RefObject } from 'react';
import { combinedPercent, type WorkerBuild } from '../worker-builds/BuildTracker';
import { commandSource, type ReviewCommand } from '../worker-builds/review-command';
import type { ReviewCard } from './model';

export function menuTaskCount(
  gameId: string | undefined,
  cards: readonly ReviewCard[],
  decisions: readonly CreatorCommand[],
  sessions: readonly QuestionSession[],
  commands: readonly ReviewCommand[],
) {
  const remaining = decisions.filter(
    (command) =>
      (gameId === undefined || commandSource(command) === gameId) &&
      !commands.some(
        (review) => commandSource(review) === commandSource(command) && review.decision_id === command.decision_id,
      ),
  );
  return cards.length + remaining.length + sessions.filter((session) => !gameId || session.game_id === gameId).length;
}

export function buildPercent(job: MemberJob): number {
  return job.state === 'done' ? 100 : (job.progressPercent ?? 0);
}

export function menuBuildProgress(workers: WorkerBuild[], builds: readonly MemberJob[]): number | undefined {
  return (
    combinedPercent(workers) ??
    (builds.length
      ? Math.round(builds.reduce((total, job) => total + buildPercent(job), 0) / builds.length)
      : undefined)
  );
}

export function closeTaskMenuOnPhone(trigger: RefObject<HTMLButtonElement | null>, close: () => void) {
  if (window.innerWidth >= 900 && window.innerWidth > window.innerHeight) return;
  trigger.current?.focus();
  close();
}

export function taskDecisionDeck(
  creatorId: string,
  sessionId: string | undefined,
  command: CreatorCommand,
  gameId?: string,
  scopedKeys?: readonly string[],
) {
  return {
    creatorId,
    sessionId,
    command,
    taskFeed: true,
    ...(gameId && !scopedKeys ? { gameScope: command.game_id } : {}),
    scopedKeys,
  };
}
