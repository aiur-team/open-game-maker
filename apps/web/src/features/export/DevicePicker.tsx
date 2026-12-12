import { useEffect, useId, useRef, type KeyboardEvent } from 'react';

import { GlassOption, GlassStatus } from '../../components/glass';

const devices = [
  { id: 'mini', label: 'Miyoo Mini Flip' },
  { id: 'deck', label: 'Steam Deck' },
  { id: 'android', label: 'Android handheld' },
  { id: 'other', label: 'Other handhelds' },
] as const;
type Device = (typeof devices)[number];

const deviceShapes = {
  mini: (
    <>
      <rect x="11" y="4" width="26" height="19" rx="3" />
      <rect x="15" y="8" width="18" height="11" rx="1" />
      <rect x="11" y="25" width="26" height="19" rx="3" />
      <path d="M17 31v6M14 34h6" />
      <circle cx="30" cy="32" r="1.6" fill="currentColor" />
      <circle cx="33" cy="36" r="1.6" fill="currentColor" />
    </>
  ),
  deck: (
    <>
      <rect x="2" y="14" width="44" height="20" rx="10" />
      <rect x="14" y="18" width="20" height="12" rx="1.5" />
      <circle cx="8.5" cy="20.5" r="2.4" />
      <circle cx="39.5" cy="20.5" r="2.4" />
      <path d="M7 27v4M5 29h4" />
      <circle cx="39.5" cy="28.5" r="1.4" fill="currentColor" />
    </>
  ),
  android: (
    <>
      <rect x="4" y="12" width="40" height="24" rx="6" />
      <rect x="13" y="16" width="22" height="16" rx="1.5" />
      <path d="M8.5 21v6M5.5 24h6" />
      <circle cx="39" cy="21.5" r="1.5" fill="currentColor" />
      <circle cx="39" cy="27" r="1.5" fill="currentColor" />
    </>
  ),
  other: (
    <>
      <path d="M14 15h20a10 10 0 0 1 9.8 12l-1.2 6a5 5 0 0 1-8.6 2.2L30 31H18l-4 4.2a5 5 0 0 1-8.6-2.2l-1.2-6A10 10 0 0 1 14 15z" />
      <path d="M14 21v7M10.5 24.5h7" />
      <circle cx="32" cy="22.5" r="1.6" fill="currentColor" />
      <circle cx="36" cy="27" r="1.6" fill="currentColor" />
    </>
  ),
};

function DeviceTile({ device, onPick, horizontal }: { device: Device; onPick?: () => void; horizontal?: boolean }) {
  const soonId = useId();
  const iconSize = horizontal ? 52 : 60;
  return (
    <GlassOption
      label={device.label}
      aria-label={device.label}
      aria-describedby={onPick ? undefined : soonId}
      aria-disabled={onPick ? undefined : true}
      material="device"
      orientation={horizontal ? 'horizontal' : 'vertical'}
      accent="go"
      onClick={onPick}
      badge={
        onPick ? undefined : (
          <GlassStatus tone="wait" id={soonId}>
            Soon
          </GlassStatus>
        )
      }
      icon={
        <svg
          viewBox="0 0 48 48"
          width={iconSize}
          height={iconSize}
          fill="none"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          {deviceShapes[device.id]}
        </svg>
      }
    />
  );
}

export function DevicePicker({ onPick }: { onPick(): void }) {
  const grid = useRef<HTMLDivElement>(null);
  useEffect(() => grid.current?.querySelector('button')?.focus(), []);

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    const direction = event.key.replace('Arrow', '');
    if (direction === event.key) return;
    const tiles = [...event.currentTarget.querySelectorAll('button')];
    const current = tiles.findIndex((tile) => tile === event.target);
    const tile = tiles[current];
    if (!tile) return;
    // The approved landscape layout has one row; portrait has two rows.
    const columns = tiles.filter((candidate) => candidate.offsetTop === tiles[0]?.offsetTop).length;
    const row = Math.floor(current / columns);
    const offsets: Record<string, number> = { Left: -1, Right: 1, Up: -columns, Down: columns };
    const offset = offsets[direction];
    if (offset === undefined) return;
    const index = current + offset;
    const horizontal = direction === 'Left' || direction === 'Right';
    const next = tiles[index];
    if (!horizontal && !next) return;
    event.preventDefault();
    event.stopPropagation();
    if (!horizontal || Math.floor(index / columns) === row) next?.focus();
  }

  return (
    <div className="handheld-device-grid" role="group" aria-label="Device" ref={grid} onKeyDown={navigate}>
      {devices.map((device) => (
        <DeviceTile key={device.id} device={device} onPick={device.id === 'mini' ? onPick : undefined} />
      ))}
    </div>
  );
}

export function SteamDeckSuggestion() {
  return (
    <section className="handheld-export-section" aria-label="Plays on">
      <h3 className="handheld-export-caption">Plays on</h3>
      <DeviceTile device={devices[1]} horizontal />
    </section>
  );
}
