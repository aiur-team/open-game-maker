import type { ReactNode } from 'react';

import { GlassEditButton, GlassOrb } from '../components/glass';
import { Icon } from '../components/Icon';
import type { GameMenuAction } from './GameMenu';

/** A game's action in the menu row, drawn over the row's ring; Edit is the shared yellow Edit circle. */
export function MenuAction({ action, close, ring }: { action: GameMenuAction; close(): void; ring: ReactNode }) {
  const props = {
    className: 'menu-circle',
    'aria-label': action.label,
    disabled: action.disabled,
    title: action.title,
    onClick: () => {
      close();
      action.onSelect();
    },
  };
  return action.id === 'edit' ? (
    <GlassEditButton {...props}>{ring}</GlassEditButton>
  ) : (
    <GlassOrb {...props}>
      {ring}
      <Icon name={action.icon} />
    </GlassOrb>
  );
}
