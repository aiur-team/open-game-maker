import { useMatch, useNavigate } from 'react-router';

import { MENU_LOOKS, MenuRow } from '../../../features/game-menu/family/MenuRow';
import type { GameExtraProps } from '../extras';

/** Rows for the menu on a game's own pages; while somebody plays, versions stay out of the menu (#3827). */
export function VersionControls({ gameId, branchId, mode, onNavigate, canEdit, canViewVersions }: GameExtraProps) {
  const navigate = useNavigate();
  const playing = useMatch('/g/:gameId') !== null;
  const query = `?v=${encodeURIComponent(branchId)}`;
  const go = async (destination: 'versions' | 'releases') => {
    if ((await onNavigate?.()) === false) return;
    void navigate(`/g/${encodeURIComponent(gameId)}/${destination}${query}`);
  };
  if (playing || mode === 'edit' || !(canEdit || canViewVersions)) return null;

  return (
    <div className="version-controls" role="group" aria-label="Versions and releases">
      <MenuRow {...MENU_LOOKS.versions} label="Versions" onClick={() => void go('versions')} />
      <MenuRow {...MENU_LOOKS.releases} label="Releases" onClick={() => void go('releases')} />
    </div>
  );
}
