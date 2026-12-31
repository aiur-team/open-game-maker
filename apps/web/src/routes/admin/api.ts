import {
  skipToken,
  useQuery,
  useQueryClient,
  type QueryClient,
  type QueryFunctionContext,
} from '@tanstack/react-query';
import { useCallback, useEffect } from 'react';

import type { BuildTimeline, Rollup } from '@ogm/contracts';

import { queryClient } from '../../app/query';
import { api, ApiError, type ApiInit } from '../../lib/api/client';
import { withDeadline } from '../../lib/api/deadline';
import { useSession } from '../../lib/api/session';
import { applyViewAs, useViewAs } from '../../lib/api/view-as';
import { adminAccountChanged, isTransientAdminError } from './AdminError';
import { useCheckStands } from './last-answer';
import type {
  AdminAllowedUser,
  AdminBudget,
  AdminBuild,
  AdminBuildData,
  AdminGame,
  AdminImportGameInput,
  AdminImportGameResult,
  AdminInvitation,
  AdminMailMessage,
  AdminMe,
  AdminSettings,
  IntakeStatus,
  RollupRow,
} from './types';

export const adminKeys = {
  me: () => ['admin', 'me'] as const,
  invites: () => ['admin', 'invites'] as const,
  users: () => ['admin', 'users'] as const,
  settings: () => ['admin', 'settings'] as const,
  budget: () => ['admin', 'budget'] as const,
  costs: () => ['admin', 'costs'] as const,
  gameplay: () => ['admin', 'gameplay'] as const,
  assets: () => ['admin', 'assets'] as const,
  games: () => ['admin', 'games'] as const,
  mail: () => ['admin', 'mail'] as const,
  mailSession: (userId?: string, sessionId?: string) => [...adminKeys.mail(), userId, sessionId] as const,
  mailList: (unopened: boolean, userId?: string, sessionId?: string) =>
    [...adminKeys.mailSession(userId, sessionId), unopened] as const,
  mailMessage: (id: string | undefined, userId?: string, sessionId?: string) =>
    [...adminKeys.mailSession(userId, sessionId), 'message', id] as const,
  intake: () => ['admin', 'intake'] as const,
  builds: () => ['admin', 'builds'] as const,
  timeline: (jobId: string) => ['admin', 'timeline', jobId] as const,
  rollups: (scope: 'game' | 'member', days: number) => ['admin', 'rollups', scope, days] as const,
};

export async function adminRequest<T>(path: string, init?: ApiInit): Promise<T> {
  try {
    return await api<T>(path, {
      ...init,
      reauthenticate: init?.reauthenticate ?? Boolean(init?.method && init.method.toUpperCase() !== 'GET'),
    });
  } catch (error) {
    // A refused `/me` must not ask for itself: every refusal would start the next request, without a pause or an end, and
    // no screen would ever hear of it.
    if (error instanceof ApiError && error.status === 403 && path !== '/me') {
      void queryClient.invalidateQueries({ queryKey: adminKeys.me() });
    }
    throw error;
  }
}

export async function invalidateAdmin(...keys: readonly (readonly unknown[])[]): Promise<void> {
  await Promise.all(keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
}

type Role = Pick<AdminMe, 'capability' | 'platformRole'>;
const sameRole = (one: Role, other: Role) =>
  one.capability === other.capability && one.platformRole === other.platformRole;
/** The role the newest API answer named. Every mounted reader hears every answer; only a new role restarts `/me`. */
const notedRoles = new WeakMap<QueryClient, Role & { userId: string }>();

export function useAdminMe(enabled = true) {
  const client = useQueryClient();
  const { data: session } = useSession();
  const userId = session?.user.id;
  const sessionId = session?.session?.id;
  const viewAs = useViewAs(userId);
  /* "View the app as" lowers the role every admin, maker and player gate reads; the cache keeps the real one. */
  const select = useCallback((data: AdminMe) => applyViewAs(data, viewAs), [viewAs]);
  const query = useQuery({
    queryKey: [...adminKeys.me(), userId, sessionId],
    queryFn: ({ signal }) =>
      withDeadline(signal, (requestSignal) => adminRequest<AdminMe>('/me', { signal: requestSignal })),
    select,
    retry: (count, error) => !(error instanceof ApiError && [401, 403].includes(error.status)) && count < 1,
    enabled: enabled && Boolean(userId),
    refetchOnMount: 'always',
    refetchInterval: 30_000,
  });
  useEffect(() => {
    if (!enabled || !userId) return;
    const key = [...adminKeys.me(), userId, sessionId] as const;
    const onAccessState = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          userId: string;
          capability: AdminMe['capability'];
          platformRole: AdminMe['platformRole'];
        }>
      ).detail;
      const noted = notedRoles.get(client);
      if (detail.userId !== userId || noted === detail) return;
      notedRoles.set(client, detail);
      const { data: current, fetchStatus } = client.getQueryState<AdminMe>(key) ?? {};
      if (current && sameRole(current, detail)) return;
      // The first `/me` is on its way and began after this role was noted. Restarting it sent it 20 times per game open.
      const alreadyAsked = noted?.userId === userId && sameRole(noted, detail);
      if (!current && fetchStatus === 'fetching' && alreadyAsked) return;
      // A response may arrive out of order. Hide privileged controls until /me re-attests the role.
      if (current) client.setQueryData<AdminMe>(key, { ...current, capability: 'player', platformRole: 'none' });
      void client
        .cancelQueries({ queryKey: key, exact: true })
        .then(() => client.resetQueries({ queryKey: key, exact: true }));
    };
    window.addEventListener('ogm:access-state', onAccessState);
    return () => window.removeEventListener('ogm:access-state', onAccessState);
  }, [client, enabled, userId, sessionId]);
  const answered = Boolean(userId && query.isFetchedAfterMount && query.isSuccess && query.data.user.id === userId);
  // A check without an answer leaves the role as it was, so an open chat keeps its text and its call (#3825). Only
  // `error` still names the gap.
  const attested = useCheckStands(JSON.stringify([userId, sessionId]), query, answered);
  return { ...query, isError: query.isError && !attested, attested };
}

/* A stalled page can spend the whole request deadline, so one transient failure must not strand the screen. */
const retryTransientOnce = (count: number, error: unknown) => count < 1 && isTransientAdminError(error);

export function useAllowedUsers(refetchOnMount?: 'always') {
  return useQuery({
    queryKey: adminKeys.users(),
    queryFn: ({ signal }) =>
      withDeadline(signal, (requestSignal) =>
        adminRequest<{ users: AdminAllowedUser[] }>('/admin/users', { signal: requestSignal }),
      ),
    retry: retryTransientOnce,
    ...(refetchOnMount && { refetchOnMount }),
  });
}

export function useInvites() {
  return useQuery({
    queryKey: adminKeys.invites(),
    queryFn: () => adminRequest<{ invitations: AdminInvitation[] }>('/admin/invites'),
    retry: false,
  });
}

export function useAdminSettings() {
  return useQuery({
    queryKey: adminKeys.settings(),
    queryFn: () => adminRequest<AdminSettings>('/admin/settings'),
    retry: false,
  });
}

export function useAdminBudget(enabledOrRefetch: boolean | 'always' = true) {
  const refetchOnMount = enabledOrRefetch === 'always' ? enabledOrRefetch : undefined;
  return useQuery({
    queryKey: adminKeys.budget(),
    queryFn: ({ signal }) =>
      withDeadline(signal, (requestSignal) => adminRequest<AdminBudget>('/admin/budget', { signal: requestSignal })),
    enabled: enabledOrRefetch !== false,
    retry: retryTransientOnce,
    ...(refetchOnMount && { refetchOnMount }),
  });
}

export async function importAdminGame(input: AdminImportGameInput, userId: string): Promise<AdminImportGameResult> {
  const game = await withDeadline(undefined, (signal) =>
    adminRequest<AdminImportGameResult>('/admin/games/import', {
      method: 'POST',
      headers: { 'x-ogm-expected-user-id': userId },
      json: input,
      signal,
      reauthenticate: false,
    }),
  );
  void invalidateAdmin(adminKeys.builds(), adminKeys.games(), ['games']);
  return game;
}

async function readAdminMail<T>(
  path: string,
  { client, queryKey, signal }: QueryFunctionContext,
  outboxKey: ReturnType<typeof adminKeys.mailSession>,
  missingIsDenial = false,
): Promise<T> {
  const [, , userId] = outboxKey;
  try {
    return await withDeadline(signal, (requestSignal) =>
      adminRequest<T>(path, {
        signal: requestSignal,
        cache: 'no-store',
        headers: userId ? { 'x-ogm-expected-user-id': userId } : undefined,
      }),
    );
  } catch (error) {
    if (
      !signal.aborted &&
      error instanceof ApiError &&
      (error.status === 401 ||
        error.status === 403 ||
        (missingIsDenial && error.status === 404) ||
        adminAccountChanged(error))
    ) {
      // Drop old data and pending reads. Mark the failed read before resetting siblings so it keeps its error.
      client.getQueryCache().find({ queryKey })?.setState({ data: undefined, error, status: 'error' });
      void client.resetQueries({
        queryKey: outboxKey,
        predicate: ({ state }) =>
          state.data !== undefined || (state.fetchStatus !== 'idle' && state.status !== 'error'),
      });
    }
    throw error;
  }
}

function fetchAdminMail(
  unopened: boolean,
  context: QueryFunctionContext,
  outboxKey: ReturnType<typeof adminKeys.mailSession>,
) {
  return readAdminMail<{ mail: AdminMailMessage[] }>(
    unopened ? '/admin/mail?unopened=1' : '/admin/mail',
    context,
    outboxKey,
  );
}

export function useAdminMail(unopened: boolean, enabled = true) {
  const { data: session } = useSession();
  const outboxKey = adminKeys.mailSession(session?.user.id, session?.session?.id);
  return useQuery({
    // Mail can contain sign-in links. Keep the cache session-scoped and release it when the reader unmounts.
    queryKey: adminKeys.mailList(unopened, session?.user.id, session?.session?.id),
    queryFn: (context) => fetchAdminMail(unopened, context, outboxKey),
    enabled: enabled && Boolean(session),
    retry: false,
    gcTime: 0,
  });
}

export function useAdminMailMessage(id: string | undefined) {
  const { data: session } = useSession();
  const outboxKey = adminKeys.mailSession(session?.user.id, session?.session?.id);
  return useQuery({
    queryKey: adminKeys.mailMessage(id, session?.user.id, session?.session?.id),
    queryFn: id
      ? (context) =>
          readAdminMail<{ message: AdminMailMessage }>(
            `/admin/mail/${encodeURIComponent(id)}`,
            context,
            outboxKey,
            true,
          )
      : skipToken,
    enabled: Boolean(session),
    retry: false,
    gcTime: 0,
  });
}

export function useAdminUnopenedMailCount() {
  const { data: session } = useSession();
  const outboxKey = adminKeys.mailSession(session?.user.id, session?.session?.id);
  return useQuery({
    queryKey: [...outboxKey, 'unopened-count'],
    queryFn: async (context) => (await fetchAdminMail(true, context, outboxKey)).mail.length,
    enabled: Boolean(session),
    retry: false,
  });
}

export function markAdminMailOpened(id: string, userId: string): Promise<void> {
  return withDeadline(undefined, (signal) =>
    adminRequest(`/admin/mail/${encodeURIComponent(id)}/opened`, {
      method: 'POST',
      headers: { 'x-ogm-expected-user-id': userId },
      signal,
    }),
  );
}

export function useIntake() {
  return useQuery({
    queryKey: adminKeys.intake(),
    queryFn: () => adminRequest<IntakeStatus>('/admin/intake'),
    retry: false,
  });
}

export function useAdminBuilds() {
  return useQuery({ queryKey: adminKeys.builds(), queryFn: fetchAdminBuilds, retry: false });
}

export function useBuildTimeline(jobId: string) {
  return useQuery({
    queryKey: adminKeys.timeline(jobId),
    queryFn: () => adminRequest<BuildTimeline>(`/analytics/builds/${encodeURIComponent(jobId)}/timeline`),
    enabled: jobId !== '',
    retry: false,
  });
}

export function useRollups(scope: 'game' | 'member', days: number, items: { id: string; label: string }[]) {
  const ids = items.map(({ id }) => id).join(',');
  return useQuery({
    queryKey: [...adminKeys.rollups(scope, days), ids],
    enabled: items.length > 0,
    initialData: items.length === 0 ? [] : undefined,
    retry: false,
    queryFn: async (): Promise<RollupRow[]> => {
      const to = new Date();
      const from = new Date(to.getTime() - days * 86_400_000);
      return Promise.all(
        items.map(async ({ id, label }) => {
          const query = new URLSearchParams({ scope, id, from: from.toISOString(), to: to.toISOString() });
          return { id, label, rollup: await adminRequest<Rollup>(`/analytics/rollups?${query}`) };
        }),
      );
    },
  });
}

export async function fetchAdminBuilds(): Promise<AdminBuildData> {
  const [{ builds }, { games }, { accounts }] = await Promise.all([
    adminRequest<{ builds: AdminBuild[] }>('/admin/builds'),
    adminRequest<{ games: AdminGame[] }>('/admin/games?includeDelisted=1'),
    adminRequest<AdminBudget>('/admin/budget'),
  ]);
  return { builds, games, accounts };
}
