import { useNavigate } from 'react-router';

import { Icon } from '../../../components/Icon';
import { GlassOrb } from '../../../components/glass';
import type { GameExtraProps } from '../extras';

export function VersionControls({ gameId, branchId, mode, onNavigate, canEdit, canViewVersions }: GameExtraProps) {
  const navigate = useNavigate();
  const query = `?v=${encodeURIComponent(branchId)}`;
  if (mode === 'edit' || !(canEdit || canViewVersions)) return null;

  return (
    <div className="version-controls" role="group" aria-label="Versions and releases">
      <GlassOrb
        aria-label="Versions"
        onClick={() => {
          onNavigate?.();
          void navigate(`/g/${encodeURIComponent(gameId)}/versions${query}`);
        }}
      >
        <Icon name="versions" />
      </GlassOrb>
      <GlassOrb
        aria-label="Releases"
        onClick={() => {
          onNavigate?.();
          void navigate(`/g/${encodeURIComponent(gameId)}/releases${query}`);
        }}
      >
        <Icon name="publish" />
      </GlassOrb>
    </div>
  );
}
