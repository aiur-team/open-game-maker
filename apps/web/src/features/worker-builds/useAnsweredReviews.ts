import type { CommandReviewEntry } from '@ogm/contracts';
import { useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api/client';
import { awakeInterval } from '../../lib/awake';
import { queryClient } from '../../app/query';
import { commandSource, type ReviewCommand } from './review-command';
import type { WorkerReview } from './useWorkerReviews';
import { decisionIdentity, sameDecision } from './useHistorySending';

const storageKey = 'ogm:answered-review-commands';
const gameIdsStorageKey = 'ogm:answered-review-game-ids';
const answerChanges = new EventTarget();
export type AnsweredCommand = { id: string; gameId: string; review: CommandReviewEntry };
export type SentReview = {
  likes: string[];
  dislikes: { option_id: string; reason?: string }[];
  notes?: string;
  liked_notes?: { option_id: string; reason: string }[];
  reReview?: boolean;
  pendingMessage?: string;
  advancePending?: boolean;
  votes?: Record<string, 'up' | 'down' | 'changes'>;
  advance?: 'prototype' | 'build' | 'ship';
  choice?: string;
  optionId?: string;
};
export type ReviewSend = {
  start?(review: SentReview): void;
  result?(review: SentReview, pending: boolean, advancePending?: boolean): void;
  settled?(): false | void;
};
export type SessionAnsweredCommand = {
  command: ReviewCommand;
  review?: SentReview;
  at?: string;
  localChoice?: boolean;
  awaitingLedger?: boolean;
  previousLedgerIds?: string[];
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
  localChoice = true,
  previousLedgerIds?: string[],
) {
  const key = scopedAnswerKey(creatorId, sessionId);
  saveAnswer(key, command, review, localChoice, awaitingLedger, previousLedgerIds);
}

export type AnsweredScope = {
  scope: 'all' | 'game' | 'chat';
  context?: { gameId: string; ticket?: string; jobId?: string };
  games: readonly string[];
  creatorId?: string;
  sessionId?: string;
  includeLedger: boolean;
  includeAllGames?: boolean;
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
  const sessionAnsweredCommands = useSessionAnsweredCommands(commandStorage);
  const [ledgerPages, setLedgerPages] = useState<Record<string, CommandReviewEntry[]>>({});
  const ledgerSnapshots = useRef(new Map<string, string[] | undefined>());
  const visibleGameIds = commands.filter((command) => !('source' in command)).map(commandSource);
  const knownGameIds = useKnownGameIds(gameStorage, visibleGameIds);
  const gameIds = Array.from(
    new Set([
      ...knownGameIds,
      ...visibleGameIds,
      ...sessionAnsweredCommands
        .filter(({ command }) => !('source' in command))
        .map(({ command }) => commandSource(command)),
      ...(scope?.context ? [scope.context.gameId] : []),
      ...(scope?.includeAllGames && scope.scope === 'all' ? scope.games : []),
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
  const snapshotCommand = (command: ReviewCommand) =>
    ledgerSnapshots.current.set(commandKey(command), snapshotLedger(ledgerPages, command));
  const rememberCommand = (command: ReviewCommand, review?: SentReview, awaitingLedger = false) => {
    const key = commandKey(command);
    const previousLedgerIds = ledgerSnapshots.current.get(key);
    ledgerSnapshots.current.delete(key);
    saveAnswer(
      commandStorage,
      command,
      review,
      awaitingLedger,
      awaitingLedger,
      previousLedgerIds,
      sessionAnsweredCommands,
    );
  };
  return {
    savedCommands,
    sessionAnsweredCommands: sessionAnsweredCommands.filter(({ command }) =>
      withinScope(scope, commandSource(command), command.ticket, command.job_id),
    ),
    rememberCommand,
    snapshotCommand,
  };
}

function useKnownGameIds(gameStorage: string, visibleGameIds: string[]) {
  const [knownGameIds, setKnownGameIds] = useState<string[]>(() => readKnownGameIds(gameStorage));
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
  return knownGameIds;
}

/** All mounted review surfaces see answer changes for their current account and browser session. */
function useSessionAnsweredCommands(commandStorage: string) {
  const [sessionAnswers, setSessionAnswers] = useState(() => ({
    key: commandStorage,
    answers: readSessionCommands(commandStorage),
  }));
  const sessionAnsweredCommands =
    sessionAnswers.key === commandStorage ? sessionAnswers.answers : readSessionCommands(commandStorage);
  useEffect(() => {
    const refresh = (event: Event) =>
      setSessionAnswers({
        key: commandStorage,
        answers: (event as CustomEvent<SessionAnsweredCommand[]>).detail,
      });
    answerChanges.addEventListener(commandStorage, refresh);
    setSessionAnswers({ key: commandStorage, answers: readSessionCommands(commandStorage) });
    return () => answerChanges.removeEventListener(commandStorage, refresh);
  }, [commandStorage]);
  return sessionAnsweredCommands;
}

function commandKey(command: ReviewCommand): string {
  return JSON.stringify([commandSource(command), ...decisionIdentity(command)]);
}

function snapshotLedger(
  ledgerPages: Record<string, CommandReviewEntry[]>,
  command: ReviewCommand,
): string[] | undefined {
  return ledgerPages[commandSource(command)]
    ?.filter((entry) => entry.decision_id === command.decision_id)
    .map((entry) => entry.id);
}

function saveAnswer(
  key: string,
  command: ReviewCommand,
  review?: SentReview,
  localChoice = false,
  awaitingLedger = false,
  previousLedgerIds?: string[],
  fallback?: SessionAnsweredCommand[],
) {
  const answers = appendAnswer(
    readSessionCommands(key, fallback),
    command,
    review,
    localChoice,
    awaitingLedger,
    previousLedgerIds,
  );
  try {
    sessionStorage.setItem(key, JSON.stringify(answers));
  } catch {
    /* Persistence is best effort. */
  }
  // Storage events do not fire in the document that wrote sessionStorage.
  answerChanges.dispatchEvent(new CustomEvent(key, { detail: answers }));
}

function appendAnswer(
  previous: SessionAnsweredCommand[],
  command: ReviewCommand,
  review?: SentReview,
  localChoice = false,
  awaitingLedger = false,
  previousLedgerIds?: string[],
): SessionAnsweredCommand[] {
  return [
    ...previous.filter(
      ({ command: prior }) => commandSource(prior) !== commandSource(command) || !sameDecision(prior, command),
    ),
    {
      command,
      ...(review ? { review } : {}),
      at: new Date().toISOString(),
      ...(localChoice ? { localChoice } : {}),
      ...(awaitingLedger ? { awaitingLedger } : {}),
      ...(previousLedgerIds ? { previousLedgerIds } : {}),
    },
  ];
}

export function readSessionCommands(key: string, fallback: SessionAnsweredCommand[] = []): SessionAnsweredCommand[] {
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
    return fallback;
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
