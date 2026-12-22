import { useMutation, useQuery } from '@tanstack/react-query';

import type {
  AgentDefaultsView,
  AgentPriorityView,
  EnergyAdminView,
  EnergyCapsUpdate,
  EnergyLimits,
  EnergyPreference,
  EnergyView,
  EnergyWindowName,
  ResourceAdminContexts,
  ResourceContexts,
} from '@ogm/contracts/browser';

import { queryClient } from '../../app/query';
import { api } from '../../lib/api/client';

export const energyKeys = {
  view: () => ['energy'] as const,
  admin: () => ['energy', 'admin'] as const,
  resources: (context: 'games' | 'admin') => ['energy', 'resources', context] as const,
  agentDefaults: () => ['energy', 'agent-defaults'] as const,
  agentPriority: () => ['energy', 'agent-priority'] as const,
};

const REFRESH_MS = 60_000;

export function useEnergy(enabled = true) {
  return useQuery({
    queryKey: energyKeys.view(),
    queryFn: () => api<EnergyView>('/energy'),
    enabled,
    refetchInterval: REFRESH_MS,
  });
}

export function useEnergyAdmin() {
  return useQuery({
    queryKey: energyKeys.admin(),
    queryFn: () => api<EnergyAdminView>('/energy/admin'),
    retry: false,
  });
}

// Resources by context (#3050): the games the viewer edits, or every player and asset use for an admin.
export function useResourceContexts() {
  return useQuery({
    queryKey: energyKeys.resources('games'),
    queryFn: () => api<ResourceContexts>('/energy/resources'),
    refetchInterval: REFRESH_MS,
  });
}

export function useResourceAdminContexts() {
  return useQuery({
    queryKey: energyKeys.resources('admin'),
    queryFn: () => api<ResourceAdminContexts>('/energy/resources/admin'),
    refetchInterval: REFRESH_MS,
    retry: false,
  });
}

// The account's model for new tickets, and the classes each model offers (#2158).
export function useAgentDefaults() {
  return useQuery({
    queryKey: energyKeys.agentDefaults(),
    queryFn: () => api<AgentDefaultsView>('/energy/agent-defaults'),
  });
}

export function useAgentPriority() {
  return useQuery({
    queryKey: energyKeys.agentPriority(),
    queryFn: () => api<AgentPriorityView>('/energy/agent-priority'),
    refetchInterval: REFRESH_MS,
    retry: false,
  });
}

export function useSetPreference() {
  return useMutation({
    mutationFn: (preference: EnergyPreference) =>
      api<EnergyView>('/energy/preference', { method: 'PUT', reauthenticate: true, json: { preference } }),
    onSuccess: (view) => {
      queryClient.setQueryData(energyKeys.view(), view);
      return queryClient.invalidateQueries({ queryKey: energyKeys.admin() });
    },
  });
}

export function useSaveLimits() {
  return useMutation({
    mutationFn: (limits: EnergyLimits) =>
      api<EnergyAdminView>('/energy/admin/limits', { method: 'PUT', reauthenticate: true, json: limits }),
    onSuccess: (view) => {
      queryClient.setQueryData(energyKeys.admin(), view);
      return queryClient.invalidateQueries({ queryKey: energyKeys.view(), exact: true });
    },
  });
}

export function useSaveCaps() {
  return useMutation({
    mutationFn: (caps: EnergyCapsUpdate) =>
      api<EnergyAdminView>('/energy/admin/caps', { method: 'PUT', reauthenticate: true, json: caps }),
    onSuccess: (view) => queryClient.setQueryData(energyKeys.admin(), view),
  });
}

export const WINDOW_LABELS: Record<EnergyWindowName, string> = {
  day: 'Today',
  week: 'This week',
  month: 'This month',
};

const WINDOW_PHRASES: Record<EnergyWindowName, string> = { day: 'today', week: 'this week', month: 'this month' };

// A refused build, said in terms of the build the player asked for.
export function energyRefusalText(
  window: EnergyWindowName | undefined,
  resetsAt?: string,
  reason?: 'weekly_user',
): string | undefined {
  if (!window) return undefined;
  const reset = resetsAt
    ? ` The limit resets ${new Date(resetsAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}.`
    : '';
  return reason === 'weekly_user'
    ? `The interim weekly job limit is exhausted.${reset}`
    : `This build exceeds the overall build budget ${WINDOW_PHRASES[window]}.${reset}`;
}

export function interimJobLeftPercent(view: EnergyView | undefined): number | null {
  if (view?.weeklyJobs) {
    const allowances = [view.weeklyJobs.newGames, view.weeklyJobs.edits].flatMap(({ limit, remaining }) =>
      limit === null || remaining === null
        ? []
        : [limit === 0 ? 0 : Math.min(100, Math.round((100 * remaining) / limit))],
    );
    if (allowances.length) return Math.min(...allowances);
  }
  return null;
}

export function displayEnergyLevel(view: EnergyView | undefined): EnergyView['level'] {
  const left = interimJobLeftPercent(view);
  const provider = view?.level ?? 'unknown';
  if (left === null) return provider;
  const jobs = left <= 0 ? 'critical' : left < 25 ? 'limited' : 'healthy';
  const severity = { unknown: -1, healthy: 0, limited: 1, critical: 2 } as const;
  return severity[provider] > severity[jobs] ? provider : jobs;
}

// The launch ring uses the tightest finite interim job allowance when one is configured.
export function energyLeftPercent(view: EnergyView | undefined): number | null {
  const jobsLeft = interimJobLeftPercent(view);
  if (jobsLeft !== null) return jobsLeft;
  const used = (view?.sources ?? [])
    .filter(({ id }) => /^(claude|codex):/.test(id) || id === 'fal')
    .flatMap(({ usedPercent, stale, basis }) =>
      usedPercent === null || stale || basis === 'unknown' ? [] : [usedPercent],
    );
  return used.length === 0 ? null : Math.round(100 - Math.max(...used));
}
