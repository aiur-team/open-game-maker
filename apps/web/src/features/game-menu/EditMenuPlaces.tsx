import { Link } from 'react-router';

import { GlassMenuItem, GlassOrb } from '../../components/glass';
import { Icon } from '../../components/Icon';
import { useEnergy } from '../energy/api';
import type { EditMenuAction } from './EditMenu';

/** Links take the library list row's look. */
export const ROW_LINK = 'ogm-glass-row ogm-glass-menu-item';
const PLACE_LINK = `${ROW_LINK} ogm-edit-menu-place`;

export function EditMenuOrbs({
  onClose,
  play,
  ask,
  onVersions,
  onBug,
}: {
  onClose(): void;
  play?: EditMenuAction;
  ask?: EditMenuAction;
  onVersions?: () => void;
  onBug?: () => void;
}) {
  const select = (action: EditMenuAction) => {
    onClose();
    action.onSelect();
  };
  return (
    <div className="ogm-edit-menu-orbs">
      {play ? (
        <GlassOrb tone="go" size="lg" aria-label={play.label} disabled={play.disabled} onClick={() => select(play)}>
          <Icon name="playFilled" />
        </GlassOrb>
      ) : null}
      {ask ? (
        <GlassOrb size="lg" aria-label={ask.label} disabled={ask.disabled} onClick={() => select(ask)}>
          <Icon name="chatBubble" />
        </GlassOrb>
      ) : null}
      {onVersions ? (
        <GlassOrb size="lg" aria-label="Publish and access" onClick={onVersions}>
          <Icon name="publishArrow" />
        </GlassOrb>
      ) : null}
      {onBug ? (
        <GlassOrb size="lg" className="ogm-edit-menu-report" aria-label="Report a bug" onClick={onBug}>
          <Icon name="bug" />
        </GlassOrb>
      ) : null}
    </div>
  );
}

export function EditMenuPlaces({
  onClose,
  onActivity,
  onVersions,
  onSettings,
  leave,
  admin,
  resources,
}: {
  onClose(): void;
  onActivity?: () => void;
  onVersions?: () => void;
  onSettings?: () => void;
  leave?: { disabled?: boolean; onSelect(): void };
  admin: boolean;
  resources: boolean;
}) {
  return (
    <div className="ogm-edit-menu-places">
      {onActivity ? (
        <GlassMenuItem className="ogm-edit-menu-place" data-place="activity" onClick={onActivity}>
          <Icon name="activity" /> Activity
        </GlassMenuItem>
      ) : null}
      {onVersions ? (
        <GlassMenuItem className="ogm-edit-menu-place" onClick={onVersions}>
          <Icon name="versionLayers" /> Versions
        </GlassMenuItem>
      ) : null}
      {onSettings ? (
        <GlassMenuItem className="ogm-edit-menu-place" onClick={onSettings}>
          <Icon name="settingsGear" /> Settings
        </GlassMenuItem>
      ) : (
        <Link className={PLACE_LINK} to="/settings" onClick={onClose}>
          <Icon name="settingsGear" /> Settings
        </Link>
      )}
      {admin ? (
        <Link className={PLACE_LINK} to="/admin" onClick={onClose}>
          <Icon name="adminShield" /> Admin
        </Link>
      ) : null}
      {leave ? (
        <GlassMenuItem
          className="ogm-edit-menu-place"
          aria-label="Games, leave game"
          disabled={leave.disabled}
          onClick={leave.onSelect}
        >
          <Icon name="games" /> Games
        </GlassMenuItem>
      ) : (
        <Link className={PLACE_LINK} to="/all" onClick={onClose}>
          <Icon name="games" /> Games
        </Link>
      )}
      {resources ? <EnergySection onClose={onClose} place /> : null}
    </div>
  );
}

// Resource readings use the same data as the resource screen.
export function EnergySection({ onClose, place }: { onClose(): void; place?: boolean }) {
  const energy = useEnergy();
  const sources = energy.data?.sources ?? [];
  const remaining = (match: (id: string) => boolean) => {
    const values = sources
      .filter((source) => match(source.id) && !source.stale && source.usedPercent !== null)
      .map((source) => source.usedPercent as number);
    return values.length ? `${Math.round(Math.max(0, Math.min(100, 100 - Math.max(...values))))}%` : '–';
  };
  const minerals = remaining((id) => /^(claude|codex):/.test(id));
  const gas = remaining((id) => id === 'fal');
  return (
    <Link
      to="/settings/energy"
      className={place ? PLACE_LINK : ROW_LINK}
      data-resources={place || undefined}
      aria-label={`Minerals ${minerals}, Gas ${gas}`}
      onClick={onClose}
    >
      <img src="/resources/minerals.svg" alt="" width="20" height="20" />
      <span>{minerals}</span>
      <img src="/resources/gas.svg" alt="" width="20" height="20" />
      <span>{gas}</span>
    </Link>
  );
}
