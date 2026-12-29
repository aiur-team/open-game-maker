import { useMutation, useQuery } from '@tanstack/react-query';

import type {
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
import { combinedReading } from './resource-readings';

export const energyKeys = {
  view: () => ['energy'] as const,
  admin: () => ['energy', 'admin'] as const,
  resources: (context: 'games' | 'admin') => ['energy', 'resources', context] as const,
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

export function useEnergyAdmin(enabled = true) {
  return useQuery({
    queryKey: energyKeys.admin(),
    queryFn: () => api<EnergyAdminView>('/energy/admin'),
    enabled,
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
    ? `This week’s new games are used up.${reset}`
    : `This build exceeds the overall build budget ${WINDOW_PHRASES[window]}.${reset}`;
}

// The launch ring: what is left of Minerals and Gas together.
export function energyLeftPercent(view: EnergyView | undefined): number | null {
  return combinedReading(view?.sources).left;
}
