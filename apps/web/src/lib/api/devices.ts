import { useQuery } from '@tanstack/react-query';

import { devicesPath, type DeviceListResponse, type DeviceSummary } from '@ogm/contracts/devices';

import { api } from './client';
import { useSession } from './session';

export const devicesQueryKey = (userId: string | undefined) => ['devices', userId] as const;

export function useDevices() {
  const { data: session } = useSession();
  const queryKey = devicesQueryKey(session?.user.id);
  const devices = useQuery({
    queryKey,
    queryFn: ({ signal }) => api<DeviceListResponse>(devicesPath(), { signal }),
    enabled: Boolean(session?.user.id),
  });
  return { devices, queryKey };
}

export function renameDevice(deviceId: string, name: string): Promise<DeviceSummary> {
  return api<DeviceSummary>(devicesPath(deviceId), { method: 'PATCH', json: { name } });
}

export function removeDevice(deviceId: string): Promise<void> {
  return api<void>(devicesPath(deviceId), { method: 'DELETE' });
}
