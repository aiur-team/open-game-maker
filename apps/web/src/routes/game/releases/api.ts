import { useQuery } from '@tanstack/react-query';

import type { ChangeNote, Release } from '@ogm/contracts/browser';

import { queryClient } from '../../../app/query';
import { api } from '../../../lib/api/client';
import { adminKeys } from '../../admin/api';
import { versionKeys } from '../versions/api';
import type { PlayersVersion } from './players';

export type PublishPreview = {
  version: string;
  /** The design revision that the list below is of. */
  rev: number;
  /** The version players had when it was listed. */
  liveReleaseId: string | null;
  changelog: { summary: string; items: ChangeNote[] };
  /** Songs picked in the editor, in bytes: new since the live release, all of them, and what one upload can hold. */
  music?: { added: number; total: number; limit: number; estimated: boolean };
  /** What a merged offer still needs before players can get it. */
  missing?: 'offer_waiting' | 'offer_clashes' | 'offer_needs_build';
};

export type RollbackPreview = { affectedSaves: number | null };
export type PublishCheckRecord = {
  id: string;
  gitSha: string;
  artifactSha256: string | null;
  testArtifactSha256: string | null;
  buildId: string | null;
  surface: 'game' | 'app';
  sizes: string[];
  checks: { name: string; result: 'passed' | 'failed' }[];
  result: 'passed' | 'failed';
  publishResult: 'pending' | 'published' | 'skipped' | 'failed';
  createdAt: string;
};

export const releaseKeys = {
  releases: (gameId: string) => ['game', gameId, 'releases'] as const,
  published: (gameId: string) => ['game', gameId, 'published'] as const,
  publishPreview: (gameId: string, buildId: string) => ['game', gameId, 'publish-preview', buildId] as const,
  rollbackPreview: (gameId: string, releaseId: string) => ['game', gameId, 'rollback-preview', releaseId] as const,
};

export function useReleases(gameId: string) {
  return useQuery({
    queryKey: releaseKeys.releases(gameId),
    queryFn: () => listReleases(gameId),
    enabled: gameId !== '',
    // Until players have the newest version, this list says where it stands.
    refetchInterval: ({ state }) => (['saving', 'retrying'].includes(state.data?.players?.state ?? '') ? 3_000 : false),
  });
}

export function usePublishChecks(gameId: string) {
  return useQuery({
    queryKey: ['game', gameId, 'publish-checks'],
    queryFn: async () =>
      (await api<{ records: PublishCheckRecord[] }>(`/games/${segment(gameId)}/publish-checks`)).records,
    enabled: gameId !== '',
  });
}

export function usePublishPreview(gameId: string, buildId: string | undefined) {
  return useQuery({
    queryKey: releaseKeys.publishPreview(gameId, buildId ?? ''),
    queryFn: () => getPublishPreview(gameId, buildId!),
    enabled: gameId !== '' && buildId !== undefined,
    /* A list from before the last edit or release would be published as if it were complete. */
    gcTime: 0,
  });
}

export function useRollbackPreview(gameId: string, releaseId: string | undefined) {
  return useQuery({
    queryKey: releaseKeys.rollbackPreview(gameId, releaseId ?? ''),
    queryFn: () => getRollbackPreview(gameId, releaseId!),
    enabled: gameId !== '' && releaseId !== undefined,
  });
}

export function listReleases(gameId: string): Promise<{ releases: Release[]; players?: PlayersVersion }> {
  return api(`/games/${segment(gameId)}/releases`);
}

export function getPublishPreview(gameId: string, buildId: string): Promise<PublishPreview> {
  return api(`/games/${segment(gameId)}/publish-preview?buildId=${segment(buildId)}`);
}

/** With `listed`, only what that list shows is published; it may first wait for its release check. */
export async function publishRelease(
  gameId: string,
  buildId: string,
  changelog: PublishPreview['changelog'],
  listed?: Pick<PublishPreview, 'rev' | 'liveReleaseId'>,
): Promise<Release | { state: 'checking' }> {
  const release = await api<Release | { state: 'checking' }>(`/games/${segment(gameId)}/publish`, {
    method: 'POST',
    json: { buildId, rev: listed?.rev, liveReleaseId: listed?.liveReleaseId, changelog },
  });
  await refreshReleaseData(gameId);
  return release;
}

/**
 * The owner's word that people may play a build that did not pass its input check. It stands on the version.
 * `released`: a release was waiting for the check, and is out now.
 */
export const overrideInputs = (gameId: string, buildId: string, reason: string): Promise<{ released: boolean }> =>
  api(`/games/${segment(gameId)}/builds/${segment(buildId)}/input-override`, { method: 'POST', json: { reason } });

export function getRollbackPreview(gameId: string, releaseId: string): Promise<RollbackPreview> {
  return api(`/games/${segment(gameId)}/rollback-preview?releaseId=${segment(releaseId)}`);
}

export async function rollbackRelease(gameId: string, releaseId: string): Promise<Release> {
  const release = await api<Release>(`/games/${segment(gameId)}/rollback`, {
    method: 'POST',
    json: { releaseId },
  });
  await refreshReleaseData(gameId);
  return release;
}

export async function refreshReleaseData(gameId: string): Promise<void> {
  const staffGames = { queryKey: adminKeys.games() };
  // An initial fetch with no cached data is reused by invalidation unless cancelled first.
  await queryClient.cancelQueries(staffGames);
  await Promise.all([
    queryClient.invalidateQueries(staffGames),
    // The menu takes the version number from the list of games.
    queryClient.invalidateQueries({ queryKey: ['games'] }),
    queryClient.invalidateQueries({ queryKey: releaseKeys.releases(gameId) }),
    queryClient.invalidateQueries({ queryKey: releaseKeys.published(gameId) }),
    queryClient.invalidateQueries({ queryKey: versionKeys.branches(gameId) }),
    queryClient.invalidateQueries({ queryKey: versionKeys.builds(gameId) }),
    queryClient.invalidateQueries({ queryKey: ['editor-baseline', gameId] }),
  ]);
}

function segment(value: string): string {
  return encodeURIComponent(value);
}
