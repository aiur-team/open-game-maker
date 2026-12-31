import type { AnalyticsEvent } from '@ogm/contracts/browser';

import { api } from '../../lib/api/client';

export type PlayEvent = Pick<
  AnalyticsEvent,
  'ts' | 'branchId' | 'releaseId' | 'env' | 'sessionId' | 'name' | 'scope' | 'marker' | 'outcome' | 'props'
>;

type AnalyticsRange = { from?: string; to?: string };

type PlayOverview = {
  plays: number;
  players: number;
  medianActiveSec: number;
  completionRate: number;
};
export type AnalyticsOverview = PlayOverview & {
  testRuns: number;
  byRelease: (PlayOverview & { releaseId: string })[];
};
export type AnalyticsFunnel = {
  markers: { marker: string; reached: number; rate: number }[];
  dropOff: { marker: string; players: number }[];
};
export type AnalyticsAttempt = { scope: string; attempts: number; clears: number; clearRate: number; stuck: number };

export async function postPlayEvents(gameId: string, events: PlayEvent[], keepalive: boolean): Promise<void> {
  await api(`/games/${encodeURIComponent(gameId)}/play-events`, { method: 'POST', json: { events }, keepalive });
}

function analyticsPath(gameId: string, view: string, range: AnalyticsRange | undefined): string {
  const params = new URLSearchParams();
  if (range?.from) params.set('from', range.from);
  if (range?.to) params.set('to', range.to);
  return `/games/${encodeURIComponent(gameId)}/analytics/${view}${params.size ? `?${params.toString()}` : ''}`;
}

export function getAnalyticsOverview(gameId: string, range?: AnalyticsRange): Promise<AnalyticsOverview> {
  return api(analyticsPath(gameId, 'overview', range));
}

export function getAnalyticsFunnel(gameId: string, range?: AnalyticsRange): Promise<AnalyticsFunnel> {
  return api(analyticsPath(gameId, 'funnel', range));
}

export async function getAnalyticsAttempts(gameId: string, range?: AnalyticsRange): Promise<AnalyticsAttempt[]> {
  const { attempts } = await api<{ attempts: AnalyticsAttempt[] }>(analyticsPath(gameId, 'attempts', range));
  return attempts;
}
