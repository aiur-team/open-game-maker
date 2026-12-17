import type { CommandReviewEntry } from '@ogm/contracts';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api/client';
import { awakeInterval } from '../../lib/awake';
import { queryClient } from '../../app/query';
import { commandSource, type ReviewCommand } from './review-command';
import type { WorkerReview } from './useWorkerReviews';

const storageKey = 'ogm:answered-review-commands';
const gameIdsStorageKey = 'ogm:answered-review-game-ids';
export type AnsweredCommand = { id: string; gameId: string; review: CommandReviewEntry };
export type SentReview = {
  likes: string[];
  dislikes: { option_id: string; reason?: string }[];
  notes?: string;
  advance?: 'prototype' | 'build' | 'ship';
  choice?: string;
  optionId?: string;
};
export type SessionAnsweredCommand = {
  command: ReviewCommand;
  review?: SentReview;
  at?: string;
  localChoice?: boolean;
  awaitingLedger?: boolean;
};

export function scopedAnswerKey(creatorId: string, sessionId?: string): string {
  return `${storageKey}:${creatorId}:${sessionId ?? 'none'}`;
}

export function rememberScopedAnswer(
  creatorId: string,
  sessionId: string | undefined,
  command: ReviewCommand,
  review: SentReview,
  awaitingLedger = false,
) {
  const key = scopedAnswerKey(creatorId, sessionId);
  try {
    sessionStorage.setItem(
      key,
      JSON.stringify(appendAnswer(readSessionCommands(key), command, review, true, awaitingLedger)),
    );
  } catch {
    /* Persistence is best effort. */
  }
}

export type AnsweredScope = {
  scope: 'all' | 'game' | 'chat';
  context?: { gameId: string; ticket?: string; jobId?: string };
  games: readonly string[];
  creatorId?: string;
  sessionId?: string;
  includeLedger: boolean;
};

export function ownerAnswerScope(
  games: readonly { id: string }[],
  creatorId: string | undefined,
  sessionId: string | undefined,
  includeLedger: boolean,
): AnsweredScope {
  return { scope: 'all', games: games.map(({ id }) => id), creatorId, sessionId, includeLedger };
}

function withinScope(scope: AnsweredScope | undefined, gameId: string, ticket?: string | null, jobId?: string | null) {
  if (!scope) return true;
  if (!scope.includeLedger || !scope.creatorId) return false;
  if (!gameId.startsWith('core') && !scope.games.includes(gameId)) return false;
  if (scope.scope === 'all') return true;
  if (!scope.context || scope.context.gameId !== gameId) return false;
  if (scope.scope === 'game') return true;
  return Boolean((ticket && ticket === scope.context.ticket) || (!ticket && jobId && jobId === scope.context.jobId));
}

export function useAnsweredReviews(
  _reviews: readonly WorkerReview[],
  commands: readonly ReviewCommand[],
  scope?: AnsweredScope,
) {
  const suffix = scope ? `:${scope.creatorId ?? 'none'}:${scope.sessionId ?? 'none'}` : '';
  const commandStorage = storageKey + suffix;
  const gameStorage = gameIdsStorageKey + suffix;
  const [sessionAnsweredCommands, setSessionAnsweredCommands] = useState<SessionAnsweredCommand[]>(() =>
    readSessionCommands(commandStorage),
  );
  const [knownGameIds, setKnownGameIds] = useState<string[]>(() => readKnownGameIds(gameStorage));
  const [ledgerPages, setLedgerPages] = useState<Record<string, CommandReviewEntry[]>>({});
  const visibleGameIds = commands.filter((command) => !('source' in command)).map(commandSource);
  const gameIds = Array.from(
    new Set([
      ...knownGameIds,
      ...visibleGameIds,
      ...sessionAnsweredCommands
        .filter(({ command }) => !('source' in command))
        .map(({ command }) => commandSource(command)),
      ...(scope?.context ? [scope.context.gameId] : []),
    ]),
  ).filter(
    (gameId) =>
      !scope ||
      (scope.includeLedger &&
        scope.creatorId &&
        scope.games.includes(gameId) &&
        (scope.scope === 'all' || scope.context?.gameId === gameId)),
  );
  useEffect(() => {
    const next = Array.from(new Set([...knownGameIds, ...visibleGameIds]));
    if (next.length === knownGameIds.length) return;
    setKnownGameIds(next);
    try {
      sessionStorage.setItem(gameStorage, JSON.stringify(next));
    } catch {
      /* Persistence is best effort. */
    }
  }, [knownGameIds, visibleGameIds.join('\u0000'), gameStorage]);
  useEffect(() => {
    let active = true;
    const refresh = () => {
      void Promise.all(
        gameIds.map(async (gameId) => {
          try {
            const page = await queryClient.fetchQuery({
              queryKey: scope
                ? ['game-review-ledger', gameId, scope.creatorId, scope.sessionId]
                : ['game-review-ledger', gameId],
              queryFn: () =>
                api<{ reviews: CommandReviewEntry[] }>(
                  `/games/${encodeURIComponent(gameId)}/reviews`,
                  ...(scope ? [{ expectedUserId: scope.creatorId }] : []),
                ),
              staleTime: 0,
            });
            if (active) setLedgerPages((previous) => ({ ...previous, [gameId]: page.reviews }));
          } catch {
            /* Failed refreshes leave the last available answer summaries visible. */
          }
        }),
      );
    };
    refresh();
    const stop = awakeInterval(refresh, 30_000);
    return () => {
      active = false;
      stop();
    };
  }, [gameIds.join('\u0000'), scope?.creatorId, scope?.sessionId]);
  const savedCommands = gameIds.flatMap((gameId): AnsweredCommand[] =>
    (ledgerPages[gameId] ?? [])
      .filter((review) => withinScope(scope, gameId, review.ticket, review.job_id))
      .map((review) => ({ id: review.id, gameId, review })),
  );
  const rememberCommand = (command: ReviewCommand, review?: SentReview, awaitingLedger = false) => {
    setSessionAnsweredCommands((previous) => {
      const next = appendAnswer(previous, command, review, awaitingLedger, awaitingLedger);
      try {
        sessionStorage.setItem(commandStorage, JSON.stringify(next));
      } catch {
        /* Persistence is best effort. */
      }
      return next;
    });
  };
  return {
    savedCommands,
    sessionAnsweredCommands: sessionAnsweredCommands.filter(({ command }) =>
      withinScope(scope, commandSource(command), command.ticket, command.job_id),
    ),
    rememberCommand,
  };
}

function appendAnswer(
  previous: SessionAnsweredCommand[],
  command: ReviewCommand,
  review?: SentReview,
  localChoice = false,
  awaitingLedger = false,
): SessionAnsweredCommand[] {
  return [
    ...previous.filter(
      ({ command: prior }) =>
        commandSource(prior) !== commandSource(command) ||
        prior.decision_id !== command.decision_id ||
        prior.version !== command.version,
    ),
    {
      command,
      ...(review ? { review } : {}),
      at: new Date().toISOString(),
      ...(localChoice ? { localChoice } : {}),
      ...(awaitingLedger ? { awaitingLedger } : {}),
    },
  ];
}

export function readSessionCommands(key: string): SessionAnsweredCommand[] {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(key) ?? '[]');
    if (!Array.isArray(value)) return [];
    return value.filter(
      (item): item is SessionAnsweredCommand =>
        typeof item === 'object' &&
        item !== null &&
        typeof item.command === 'object' &&
        item.command !== null &&
        'decision_id' in item.command &&
        typeof item.command.decision_id === 'string',
    );
  } catch {
    return [];
  }
}

function readKnownGameIds(key: string): string[] {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(key) ?? '[]');
    return Array.isArray(value)
      ? value.filter((item): item is string => typeof item === 'string' && item.length > 0)
      : [];
  } catch {
    return [];
  }
}
