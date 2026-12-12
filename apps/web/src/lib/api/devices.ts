import { useQuery } from '@tanstack/react-query';

import { devicesPath, type DeviceListResponse, type DeviceSummary, type PairJson } from '@ogm/contracts/devices';
import type { RecordOutcome } from '@ogm/contracts/scores';

import { api } from './client';
import { useSession } from './session';

export const devicesQueryKey = (userId: string | undefined) => ['devices', userId] as const;

export function useDevices() {
  const { data: session } = useSession();
  const userId = session?.user.id;
  const queryKey = devicesQueryKey(userId);
  const devices = useQuery({
    queryKey,
    queryFn: ({ signal }) => api<DeviceListResponse>(devicesPath(), { signal }),
    enabled: Boolean(userId),
  });
  return { devices, queryKey, userId };
}

export function renameDevice(deviceId: string, name: string): Promise<DeviceSummary> {
  return api<DeviceSummary>(devicesPath(deviceId), { method: 'PATCH', json: { name } });
}

export function removeDevice(deviceId: string): Promise<void> {
  return api<void>(devicesPath(deviceId), { method: 'DELETE' });
}

export type ImportProfile = { profileId: string; name: string; mappedToMe: boolean };
export type ImportBest = { game: string; player: string; board: string; value: number };
export type KnownDeviceImport = {
  device: { deviceId: string; known: true; name: string };
  summary: {
    scores: number;
    newScores: number;
    newBests: ImportBest[];
    duplicates: number;
    flagged: number;
    savesApplied: number;
    saveConflicts: number;
    unsupported: number;
  };
  profiles: ImportProfile[];
  results: RecordOutcome[];
};
export type UnlinkedImportDevice = { known: false; deviceId: string; publicKey: string };
export type DeviceImport = KnownDeviceImport | { device: UnlinkedImportDevice };
type DeviceLink = { device: DeviceSummary; pairJson: PairJson };

const importsPath = '/me/device-imports';

export function postDeviceImport(body: string, dryRun: boolean, signal?: AbortSignal): Promise<DeviceImport> {
  return api<DeviceImport>(dryRun ? `${importsPath}?dryRun=1` : importsPath, {
    method: 'POST',
    headers: { 'content-type': 'application/x-ndjson' },
    body,
    signal,
  });
}

export function linkDevice(
  { deviceId, publicKey }: UnlinkedImportDevice,
  name: string,
  signal?: AbortSignal,
): Promise<DeviceLink> {
  return api(`${importsPath}/link`, { method: 'POST', json: { deviceId, publicKey, name, kind: 'miyoo' }, signal });
}

export async function downloadDevicePair(deviceId: string): Promise<void> {
  const { pairJson } = await api<DeviceLink>(`${importsPath}/link`, { method: 'POST', json: { deviceId } });
  downloadPairFile(pairJson);
}

export function downloadPairFile(pairJson: PairJson) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(pairJson)], { type: 'application/json' }));
  const download = document.createElement('a');
  download.href = url;
  download.download = 'pair.json';
  download.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function mapDeviceProfile(deviceId: string, profile: ImportProfile, userId: string | null, signal: AbortSignal) {
  return api(`${devicesPath(deviceId)}/profiles/${encodeURIComponent(profile.profileId)}`, {
    method: 'PATCH',
    json: { userId, name: profile.name },
    signal,
  });
}
