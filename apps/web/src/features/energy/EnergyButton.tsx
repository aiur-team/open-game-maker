import { Link } from 'react-router';

import { Icon } from '../../components/Icon';
import { MenuRing } from '../../components/MenuCircle';
import { GlassOrb } from '../../components/glass/Glass';
import { displayEnergyLevel, energyLeftPercent, interimJobLeftPercent, useEnergy } from './api';
import { EnergyWindows, LEVEL_LABELS } from './EnergyWindows';
import './energy.css';

export const GAMES_RESOURCES_PATH = '/settings/energy?from=games';

// The studio menu's Energy control: a ring of what's left in the tightest window.
export function EnergyButton({ open, onToggle }: { open: boolean; onToggle(): void }) {
  const energy = useEnergy();
  const left = energyLeftPercent(energy.data);
  const level = displayEnergyLevel(energy.data);

  return (
    <GlassOrb
      className="menu-circle energy-button"
      data-level={level}
      aria-label={`Minerals and Gas: ${LEVEL_LABELS[level]}${interimJobLeftPercent(energy.data) !== null ? `, interim job allowance ${left}% left` : ''}`}
      aria-expanded={open}
      aria-controls="energy-detail"
      onClick={onToggle}
    >
      <MenuRing percent={left ?? 0} />
      <Icon name="energy" />
    </GlassOrb>
  );
}

// The day/week/month detail; it opens the Minerals and Gas settings, or from game select Resources for all games (#3050).
export function EnergyDetail({ close, gameSelect = false }: { close(): void; gameSelect?: boolean }) {
  const energy = useEnergy();
  if (!energy.data) return null;
  return (
    <Link
      id="energy-detail"
      className="energy-detail"
      aria-label="Minerals and Gas settings"
      to={gameSelect ? GAMES_RESOURCES_PATH : '/settings/energy'}
      onClick={close}
    >
      <EnergyWindows view={energy.data} />
    </Link>
  );
}
