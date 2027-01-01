import type { ReactNode } from 'react';

import '../../../components/glass/glass-board.css';
import { GlassDialog, GlassOrb, GlassPinnedNav } from '../../../components/glass';
import { Icon } from '../../../components/Icon';
import './menu-family.css';
import './access-tool.css';

/** Who may play or edit one game, on a page of its own (docs/design/ux-canvas/project/Access.dc.html). */
export function AccessWindow({ onClose, children }: { onClose(): void; children: ReactNode }) {
  return (
    <GlassDialog
      variant="page"
      title="Access"
      theme="dark"
      className="mf-access-page"
      onClose={onClose}
      heading={(id) => (
        <GlassPinnedNav className="mf-access-top" material="canvas">
          <GlassOrb size="sm" material="canvas" edge="cut" aria-label="Back" onClick={onClose}>
            <Icon name="back" size={18} />
          </GlassOrb>
          <h1 id={id} className="h1">
            Access
          </h1>
        </GlassPinnedNav>
      )}
    >
      <div className="mf-access-body">{children}</div>
    </GlassDialog>
  );
}
