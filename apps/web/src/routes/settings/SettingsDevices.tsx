import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

import type { DeviceKind, DeviceListResponse, DeviceSummary } from '@ogm/contracts/devices';

import { Icon } from '../../components/Icon';
import { GlassButton, GlassDialog, GlassInput, GlassOrb, GlassRow } from '../../components/glass';
import { useSession } from '../../lib/api/session';
import { type devicesQueryKey, removeDevice, renameDevice, useDevices } from '../../lib/api/devices';
import { lastSeen } from './last-seen';
import { SettingsDeviceActions } from './SettingsDeviceActions';
import kit from '../glass-kit.module.css';

const KIND_LABELS: Record<DeviceKind, string> = { miyoo: 'Miyoo', steamdeck: 'Steam Deck', other: 'Other device' };

function DeviceRow({
  device,
  queryKey,
  onRemove,
}: {
  device: DeviceSummary;
  queryKey: ReturnType<typeof devicesQueryKey>;
  onRemove(): void;
}) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<string>();
  const name = draft ?? device.name;
  const rename = useMutation({
    mutationFn: () => renameDevice(device.deviceId, name.trim()),
    onSuccess: (updated) => {
      queryClient.setQueryData<DeviceListResponse>(
        queryKey,
        (current) =>
          current && { devices: current.devices.map((item) => (item.deviceId === updated.deviceId ? updated : item)) },
      );
      setDraft(undefined);
    },
  });
  const changed = name.trim() !== device.name;

  return (
    <GlassRow className="settings-row">
      <div className="settings-grow">
        <form
          className="settings-name"
          onSubmit={(event) => {
            event.preventDefault();
            if (changed && name.trim() && !rename.isPending) rename.mutate();
          }}
        >
          <GlassInput
            aria-label={`Device name for ${device.name}`}
            maxLength={60}
            readOnly={rename.isPending}
            required
            value={name}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
              event.preventDefault();
              event.stopPropagation();
              event.currentTarget.form?.requestSubmit();
            }}
            onChange={(event) => {
              rename.reset();
              setDraft(event.currentTarget.value);
            }}
          />
          {changed && (
            <GlassOrb size="sm" type="submit" aria-label="Save device name" disabled={rename.isPending || !name.trim()}>
              <Icon name="check" />
            </GlassOrb>
          )}
        </form>
        <small>
          {KIND_LABELS[device.kind]}
          {' · '}
          {device.lastSeenAt ? <time dateTime={device.lastSeenAt}>{lastSeen(device.lastSeenAt)}</time> : 'Never seen'}
        </small>
        {rename.isError && <small role="alert">Could not save the device name. Try again.</small>}
      </div>
      <GlassOrb size="sm" aria-label={`Remove ${device.name}`} disabled={rename.isPending} onClick={onRemove}>
        <Icon name="trash" />
      </GlassOrb>
    </GlassRow>
  );
}

export function SettingsDevices() {
  /* Game files needs a signed-in session to find this device's files; without one the section stays out. */
  const { data: session } = useSession();
  const { devices, queryKey } = useDevices();
  const queryClient = useQueryClient();
  const [confirmation, setConfirmation] = useState<DeviceSummary | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const remove = useMutation({
    mutationFn: removeDevice,
    onSuccess: (_result, deviceId) => {
      queryClient.setQueryData<DeviceListResponse>(
        queryKey,
        (current) => current && { devices: current.devices.filter((item) => item.deviceId !== deviceId) },
      );
      setConfirmation(null);
    },
  });
  useEffect(() => {
    if (remove.isSuccess && confirmation === null) listRef.current?.focus();
  }, [confirmation, remove.isSuccess]);

  return (
    <>
      <section className="account-sec" aria-labelledby="account-devices" ref={listRef} tabIndex={-1}>
        <h2 className={kit.cap} id="account-devices">
          Devices
        </h2>
        {session?.session?.id && <SettingsDeviceActions part="files" />}
        {devices.isPending && <p role="status">Loading devices…</p>}
        {devices.isError && (
          <div className="settings-column">
            <p role="alert">Could not load devices.</p>
            <GlassButton onClick={() => void devices.refetch()}>Try again</GlassButton>
          </div>
        )}
        {devices.data?.devices.map((device) => (
          <DeviceRow
            key={device.deviceId}
            device={device}
            queryKey={queryKey}
            onRemove={() => {
              remove.reset();
              setConfirmation(device);
            }}
          />
        ))}
      </section>
      {confirmation && (
        <GlassDialog
          className="settings-device-confirm"
          backdropClassName="settings-device-scrim"
          title={`Remove ${confirmation.name}?`}
          onClose={() => {
            if (!remove.isPending) setConfirmation(null);
          }}
        >
          <p>It stops syncing until you export to it again.</p>
          {remove.isError && <p role="alert">Could not remove this device. Try again.</p>}
          <div className="settings-device-actions">
            <GlassButton tone="ghost" disabled={remove.isPending} onClick={() => setConfirmation(null)}>
              Cancel
            </GlassButton>
            <GlassButton tone="danger" disabled={remove.isPending} onClick={() => remove.mutate(confirmation.deviceId)}>
              {remove.isPending ? 'Removing…' : 'Remove device'}
            </GlassButton>
          </div>
        </GlassDialog>
      )}
    </>
  );
}
