import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router';

import type { DeviceKind, DeviceListResponse, DeviceSummary } from '@ogm/contracts/devices';

import { useApprovedDesktopLayout } from '../../app/StudioChrome';
import { Icon } from '../../components/Icon';
import { GlassButton, GlassDialog, GlassInput, GlassOrb, GlassRow } from '../../components/glass';
import { useSession } from '../../lib/api/session';
import { type devicesQueryKey, removeDevice, renameDevice, useDevices } from '../../lib/api/devices';
import { SettingsDeviceActions } from './SettingsDeviceActions';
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
        {/* SettingsHierarchy.dc.html line 45: the board's phone, for what lives on a device. */}
        <svg
          viewBox="0 0 24 24"
          width="18"
          height="18"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <rect x="6" y="3" width="12" height="18" rx="2" />
          <path d="M11 18h2" />
        </svg>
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
  const approvedDesktop = useApprovedDesktopLayout();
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
    <SettingsPage title="Devices" back="/settings" alignWithMenu={!approvedDesktop}>
      <div
        className="settings-column settings-device-list"
        role="region"
        aria-label="Paired devices"
        ref={listRef}
        tabIndex={-1}
      >
        <h2 className="settings-cap" id="settings-paired">
          Paired
        </h2>
        {devices.isPending && <p role="status">Loading devices…</p>}
        {devices.isError && (
          <div className="settings-column">
            <p role="alert">Could not load devices.</p>
            <GlassButton onClick={() => void devices.refetch()}>Try again</GlassButton>
          </div>
        )}
        {devices.data?.devices.length === 0 && (
          <GlassRow className="settings-row">
            <span className="settings-grow">
              <small>No paired devices</small>
            </span>
          </GlassRow>
        )}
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
      {session?.session?.id && (
        <section className="settings-column settings-device-list" aria-labelledby="settings-on-device">
          <h2 className="settings-cap" id="settings-on-device">
            On this device
          </h2>
          <SettingsDeviceActions part="files" />
        </section>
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
