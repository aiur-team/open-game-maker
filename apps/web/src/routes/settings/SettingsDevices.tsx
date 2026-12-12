import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router';

import type { DeviceKind, DeviceListResponse, DeviceSummary } from '@ogm/contracts/devices';

import { Icon } from '../../components/Icon';
import { GlassButton, GlassDialog, GlassInput, GlassOrb, GlassRow } from '../../components/glass';
import { ImportSheet } from '../../features/export/ImportSheet';
import {
  type devicesQueryKey,
  downloadDevicePair,
  removeDevice,
  renameDevice,
  useDevices,
} from '../../lib/api/devices';
import { SettingsPage } from './SettingsPage';

const KIND_LABELS: Record<DeviceKind, string> = { miyoo: 'Miyoo', steamdeck: 'Steam Deck', other: 'Other device' };
const seenTime = new Intl.RelativeTimeFormat(undefined, { style: 'short' });

function lastSeen(value: string): string {
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(value)) / 60_000));
  if (minutes === 0) return 'Last seen just now';
  if (minutes < 60) return `Last seen ${seenTime.format(-minutes, 'minute')}`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Last seen ${seenTime.format(-hours, 'hour')}`;
  return `Last seen ${seenTime.format(-Math.floor(hours / 24), 'day')}`;
}

export function SettingsDevicesRow() {
  const { devices } = useDevices();
  const label = useId();
  const paired = devices.data?.devices;
  const recent = paired?.find((device) => device.lastSeenAt)?.lastSeenAt;
  return (
    <Link
      className="ogm-glass-row settings-row"
      to="/settings/devices"
      aria-labelledby={label}
      aria-describedby={paired ? `${label}-summary` : undefined}
    >
      <span className="settings-icon" aria-hidden="true">
        <Icon name="link" />
      </span>
      <span className="settings-grow">
        <span id={label}>Devices</span>
        {paired && (
          <small id={`${label}-summary`}>
            {paired.length === 0 ? 'None paired' : `${paired.length} ${paired.length === 1 ? 'device' : 'devices'}`}
            {recent && ` · ${lastSeen(recent)}`}
          </small>
        )}
      </span>
      <Icon name="caretRight" />
    </Link>
  );
}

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
  const pairing = useMutation({ mutationFn: () => downloadDevicePair(device.deviceId) });
  const name = draft ?? device.name;
  const rename = useMutation({
    mutationFn: () => renameDevice(device.deviceId, name.trim()),
    onSuccess: async (updated) => {
      await queryClient.cancelQueries({ queryKey, exact: true });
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
        {pairing.isError && <small role="alert">Could not download pair.json. Try again.</small>}
      </div>
      {device.pairedVia === 'file' && (
        <GlassOrb
          size="sm"
          aria-label={`Download pair.json for ${device.name}`}
          aria-disabled={pairing.isPending}
          onClick={() => pairing.mutate()}
        >
          <Icon name="download" />
        </GlassOrb>
      )}
      <GlassOrb size="sm" aria-label={`Remove ${device.name}`} disabled={rename.isPending} onClick={onRemove}>
        <Icon name="trash" />
      </GlassOrb>
    </GlassRow>
  );
}

export function SettingsDevices() {
  const { devices, queryKey, userId } = useDevices();
  const queryClient = useQueryClient();
  const [importOpen, setImportOpen] = useState(false);
  const [confirmation, setConfirmation] = useState<DeviceSummary | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const remove = useMutation({
    mutationFn: removeDevice,
    onSuccess: async (_result, deviceId) => {
      await queryClient.cancelQueries({ queryKey, exact: true });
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
    <SettingsPage title="Devices" back="/settings">
      {userId && (
        <GlassButton className="settings-row" shape="card" block onClick={() => setImportOpen(true)}>
          <span className="settings-icon" aria-hidden="true">
            <Icon name="link" />
          </span>
          <span className="settings-grow">Import from SD card</span>
          <Icon name="caretRight" />
        </GlassButton>
      )}
      <div
        className="settings-column settings-device-list"
        role="region"
        aria-label="Paired devices"
        ref={listRef}
        tabIndex={-1}
      >
        {devices.isPending && <p role="status">Loading devices…</p>}
        {devices.isError && (
          <div className="settings-column">
            <p role="alert">Could not load devices.</p>
            <GlassButton onClick={() => void devices.refetch()}>Try again</GlassButton>
          </div>
        )}
        {devices.data?.devices.length === 0 && <p>No paired devices</p>}
        {devices.data && devices.data.devices.length > 0 && (
          <div className="settings-group">
            {devices.data.devices.map((device) => (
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
          </div>
        )}
      </div>
      {userId && importOpen && (
        <ImportSheet
          key={userId}
          userId={userId}
          onClose={() => setImportOpen(false)}
          onLinked={() => void queryClient.invalidateQueries({ queryKey, exact: true })}
        />
      )}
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
    </SettingsPage>
  );
}
