import { Link, useLocation } from 'react-router';

import { useEnergy } from '../energy/api';
import type { EditMenuAction } from './EditMenu';

/**
 * The menu's Minerals and Gas row; its readings are the resource screen's. In the editor it opens that game's Resources
 * over it, its address kept (#2158). A game being played or shared, or one the viewer cannot edit, has no such page.
 */
export function EditMenuResources({
  gamePath,
  play,
  onClose,
}: {
  gamePath?: string;
  play?: EditMenuAction;
  onClose(): void;
}) {
  const { search } = useLocation();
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
      to={gamePath && play && !play.disabled ? { pathname: `${gamePath}/resources`, search } : '/settings/energy'}
      className="ogm-glass-row ogm-glass-menu-item"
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
