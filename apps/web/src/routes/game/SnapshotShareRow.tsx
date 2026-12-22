import type { CSSProperties } from 'react';

import type { GameMenuAction } from '../../app/GameMenu';
import { GlassMenuItem } from '../../components/glass';
import { Icon } from '../../components/Icon';

export function SnapshotShareRow({ action }: { action?: GameMenuAction }) {
  if (!action) return null;
  return (
    <GlassMenuItem className="mf-row" disabled={action.disabled} onClick={action.onSelect}>
      <span className="mf-tint" style={{ '--k': 'var(--blue-b)' } as CSSProperties}>
        <Icon name={action.icon} />
      </span>
      <span className="mf-grow">{action.label}</span>
    </GlassMenuItem>
  );
}
