import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';

import type { CommandReview, CreatorCommandsPage, GameCommand, GameCommandsPage } from '@ogm/contracts';

import { queryClient } from '../../app/query';
import { api, ApiError } from '../../lib/api/client';
import { REVIEW_LIST_MS, withDeadline } from '../../lib/api/deadline';
import { useSession } from '../../lib/api/session';
import { pollWithAccess } from '../../lib/api/poll-access';
import { answerJobCommand } from '../build-chat/commands';
import type { CoreReviewCommand, ReviewTarget } from '../worker-builds/review-command';
import { useMissingMedia } from '../worker-builds/MissingMedia';
import { shownDecisions } from './open-decisions';

// The game's open aiur Commands (M3). Polling matches the build list: a Command opened by a running agent shows up
// without a reload.
const POLL_MS = 30_000;
export const REVIEW_POLL_MS = 30_000;
const EMPTY: GameCommand[] = [];

export const gameCommandsQueryKey = (gameId: string) => ['game-commands', gameId] as const;

function commandAccessDenied(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    ([401, 403, 404].includes(error.status) ||
      (error.status === 409 &&
        typeof error.body === 'object' &&
        error.body !== null &&
        'error' in error.body &&
        error.body.error === 'command_account_changed'))
  );
}

export function useGameCommands(gameId: string | null | undefined) {
  const { data: session } = useSession();
  const userId = session?.user.id;
  const sessionId = session?.session?.id;
  const query = useQuery({
    queryKey: [...gameCommandsQueryKey(gameId ?? ''), userId, sessionId],
    enabled: Boolean(gameId && userId),
    queryFn: ({ signal }) =>
      withDeadline(
        signal,
        (requestSignal) =>
          api<GameCommandsPage>(`/games/${encodeURIComponent(gameId!)}/commands`, {
            signal: requestSignal,
            headers: { 'x-ogm-expected-user-id': userId! },
          }),
        REVIEW_LIST_MS,
      ),
    refetchInterval: POLL_MS,
    retry: false,
  });
  const accessDenied = commandAccessDenied(query.error);
  const visible = userId && !accessDenied ? query.data : undefined;
  const missingMediaPaths = (visible?.missing_media_commands ?? []).map(
    ({ game_id, decision_id }) =>
      `/games/${encodeURIComponent(game_id)}/commands/${encodeURIComponent(decision_id)}/missing-media`,
  );
  useMissingMedia(missingMediaPaths);
  return { ...query, accessDenied, commands: visible?.commands ?? EMPTY };
}

const NO_DECISIONS: CreatorCommandsPage['commands'] = [];
const NO_SESSIONS: NonNullable<CreatorCommandsPage['question_sessions']> = [];
export const creatorCommandsQueryKey = ['creator-commands'] as const;

// The menu's decision inbox: the signed-in creator's player-facing Commands across all their games, in priority order.
// Keyed by the creator, so one account's decisions are never shown to the next one signed in on this device.
export function useCreatorCommands(creatorId: string | undefined, sessionId?: string) {
  const enabled = creatorId !== undefined;
  const query = useQuery({
    queryKey: [...creatorCommandsQueryKey, creatorId, sessionId],
    enabled,
    queryFn: ({ signal }) =>
      pollWithAccess(sessionId, '/me/commands', () =>
        api<CreatorCommandsPage & { denied?: boolean; unavailable?: boolean }>('/me/commands', {
          signal,
          headers: { 'x-ogm-expected-user-id': creatorId! },
        }),
      ).catch((error: unknown) => {
        if (commandAccessDenied(error)) return { commands: [], question_sessions: [], denied: true };
        throw error;
      }),
    refetchInterval: ({ state }) => (state.data?.denied ? false : POLL_MS),
    retry: false,
  });
  const { data } = query;
  const commands = useMemo(() => (data?.commands ? shownDecisions(data) : NO_DECISIONS), [data]);
  return {
    ...query,
    denied: query.data?.denied === true,
    commands: enabled ? commands : NO_DECISIONS,
    // Games whose queued product questions offer a quick voice chat (ticket 612): one entry each, never opened on its own.
    sessions: enabled ? (query.data?.question_sessions ?? NO_SESSIONS) : NO_SESSIONS,
  };
}

// The review screen includes every creator Command, including questions queued for voice.
export function useCreatorReviewCommands(creatorId: string | undefined, allGames = false, sessionId?: string) {
  const query = useQuery({
    queryKey: [...creatorCommandsQueryKey, creatorId, 'review', allGames ? 'all' : 'own', sessionId],
    enabled: Boolean(creatorId),
    queryFn: ({ signal }) =>
      pollWithAccess(sessionId, '/me/commands', () =>
        api<CreatorCommandsPage & { unavailable?: boolean }>(
          `/me/commands?includeQuestions=1${allGames ? '' : '&owned=1'}`,
          { signal, headers: { 'x-ogm-expected-user-id': creatorId! } },
        ),
      ),
    refetchInterval: ({ state }) =>
      state.error instanceof ApiError && [401, 403].includes(state.error.status) ? false : REVIEW_POLL_MS,
    retry: false,
  });
  const accessDenied = commandAccessDenied(query.error);
  const visible = creatorId && !accessDenied ? query.data : undefined;
  const missingMediaPaths = visible
    ? (visible.missing_media_commands ?? []).map(
        ({ game_id, decision_id }) =>
          `/games/${encodeURIComponent(game_id)}/commands/${encodeURIComponent(decision_id)}/missing-media`,
      )
    : [];
  useMissingMedia(missingMediaPaths);
  return {
    commands: visible?.commands ?? NO_DECISIONS,
    decisionIds: visible?.game_decision_ids ?? [],
    error: query.isError || query.data?.unavailable === true,
    loading: query.isLoading,
  };
}

type CorePage = {
  commands: CoreReviewCommand[];
  targets: ReviewTarget[];
  targetsUnavailable?: boolean;
  denied?: boolean;
  // aiur is switched off: the list holds only the relay's review cards.
  source?: 'off';
};

export function useCoreReviewCommands(creatorId: string | undefined, sessionId?: string) {
  const query = useQuery({
    queryKey: [...creatorCommandsQueryKey, creatorId, 'core', sessionId],
    enabled: Boolean(creatorId),
    // Only the instance owner and administrators have core Commands; anyone else is refused, which is an empty list, not a failed load.
    queryFn: () =>
      pollWithAccess(sessionId, '/me/core-commands', () => api<CorePage>('/me/core-commands')).catch(
        (error: unknown): CorePage => {
          if (error instanceof ApiError && [401, 403].includes(error.status))
            return { commands: [], targets: [], denied: true };
          throw error;
        },
      ),
    refetchInterval: ({ state }) => (state.data?.denied ? false : REVIEW_POLL_MS),
    retry: false,
  });
  return {
    commands: creatorId ? (query.data?.commands ?? []) : [],
    targets: creatorId ? (query.data?.targets ?? []) : [],
    error: query.isError || query.data?.targetsUnavailable === true,
    loading: query.isLoading,
  };
}

// A Command a job owns answers through the job's Command route. A Command with no job — a registered game's, read
// from its own aiur instance — has no Command to validate against, so it answers through the game's route with the
// version the player saw. Both end at aiur's canonical Decision API, and a review deck's like/dislike map travels
// either way so the game's ledger records it.
export async function answerCommand(
  gameId: string,
  command: GameCommand,
  optionId: string,
  review?: CommandReview,
  expectedUserId?: string,
  /** Receives a direct answer's response, e.g. the repair job a bug report's Approve starts. */
  onResponse?: (response: { job_id?: string }) => void,
): Promise<'sent' | 'ledger-pending'> {
  const carried =
    review === undefined
      ? {}
      : {
          review,
          ...(review.dislikes.length && !review.likes.length ? { change_request: true } : {}),
        };
  let ledgerPending = false;
  try {
    if (command.job_id === null) {
      const response = await api<{ job_id?: string } | undefined>(
        `/games/${encodeURIComponent(gameId)}/commands/${encodeURIComponent(command.decision_id)}/answer`,
        {
          method: 'POST',
          reauthenticate: true,
          ...(expectedUserId ? { expectedUserId } : {}),
          json: { option_id: optionId, version: command.version, ...carried },
        },
      );
      if (response && typeof response === 'object') onResponse?.(response);
    } else {
      await answerJobCommand(command.job_id, command.command_id, optionId, review, undefined, { expectedUserId });
    }
  } catch (error) {
    if (!(
      error instanceof ApiError &&
      error.status === 503 &&
      typeof error.body === 'object' &&
      error.body !== null &&
      'error' in error.body &&
      error.body.error === 'review_ledger_pending'
    ))
      throw error;
    ledgerPending = true;
  }
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: gameCommandsQueryKey(gameId) }),
    queryClient.invalidateQueries({ queryKey: creatorCommandsQueryKey }),
    queryClient.invalidateQueries({ queryKey: ['tasks'] }),
  ]);
  return ledgerPending ? 'ledger-pending' : 'sent';
}
