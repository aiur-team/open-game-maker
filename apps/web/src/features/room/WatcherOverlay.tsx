import { useEffect } from 'react';

import type { Presence } from '@ogm/contracts';

import { GlassSegmented } from '../../components/glass';

const CAMERA_OPTIONS = [
  { value: 'follow', label: 'Follow' },
  { value: 'free', label: 'Free' },
] as const;

type WatcherOverlayProps = {
  branchName: string;
  camera?: 'follow' | 'free';
  catchingUp?: boolean;
  onCamera?: (mode: 'follow' | 'free') => void;
  onSelection?: (ids: readonly string[]) => void;
  presence: Presence;
  version?: string;
};

export function WatcherOverlay({
  branchName,
  camera = 'follow',
  catchingUp = false,
  onCamera,
  onSelection,
  presence,
  version,
}: WatcherOverlayProps) {
  useEffect(() => {
    onSelection?.(presence.privateMode ? [] : presence.selection);
  }, [onSelection, presence.privateMode, presence.selection]);

  return (
    <aside className="watcher-overlay" aria-label="Room status">
      {onCamera ? (
        <div className="watcher-camera">
          <GlassSegmented
            label="Camera"
            value={camera}
            options={CAMERA_OPTIONS}
            onValueChange={(value) => onCamera(value as 'follow' | 'free')}
          />
        </div>
      ) : null}
      <span className="room-version-badge">{version === undefined ? branchName : `${branchName} · v${version}`}</span>
      <div className="watcher-status" aria-live="polite">
        {catchingUp ? <span role="status">catching up</span> : null}
        {presence.privateMode ? <span>talking to the builder…</span> : null}
        {presence.building ? (
          <span>
            building… {presence.building.label} {Math.round(presence.building.pct)}%
          </span>
        ) : null}
      </div>
    </aside>
  );
}
