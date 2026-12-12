import { useState } from 'react';

import { Icon } from '../../../../components/Icon';
import { GlassButton, GlassDialog, GlassMenu, GlassMenuItem, GlassSheet } from '../../../../components/glass';
import { lib, Row, type Collection } from './shared';

function DialogDemo() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <GlassButton onClick={() => setOpen(true)}>Open dialog</GlassButton>
      {open && (
        <GlassDialog title="Leave game?" onClose={() => setOpen(false)}>
          <Row>
            <GlassButton tone="ghost" onClick={() => setOpen(false)}>
              Stay
            </GlassButton>
            <GlassButton tone="danger" onClick={() => setOpen(false)}>
              Leave
            </GlassButton>
          </Row>
        </GlassDialog>
      )}
    </>
  );
}

export const MODALS_COLLECTION: Collection = {
  id: 'modals',
  title: 'Modals, sheets and menus',
  rule: 'A question that blocks is a GlassDialog; a panel that slides over is a GlassSheet; a list of actions is a GlassMenu.',
  entries: [
    {
      id: 'glass-dialog',
      name: 'GlassDialog',
      status: 'preferred',
      rule: 'Modal with focus trap and focus return. Never build a modal on components/Dialog directly.',
      importLine: lib('GlassDialog'),
      exports: ['GlassDialog'],
      material: 'glass',
      demo: () => <DialogDemo />,
    },
    {
      id: 'glass-sheet',
      name: 'GlassSheet',
      status: 'preferred',
      rule: 'Non-blocking panel; placement="bottom" for phone trays.',
      importLine: lib('GlassSheet'),
      exports: ['GlassSheet'],
      material: 'glass',
      demo: () => (
        <div className="ui-demo-frame">
          <GlassSheet placement="bottom">
            <GlassMenuItem>Sheet row</GlassMenuItem>
          </GlassSheet>
        </div>
      ),
    },
    {
      id: 'glass-menu',
      name: 'GlassMenu + GlassMenuItem',
      status: 'preferred',
      rule: 'Menus of actions (game menu, studio menu). Each item is a row button.',
      importLine: lib('GlassMenu', 'GlassMenuItem'),
      exports: ['GlassMenu', 'GlassMenuItem'],
      material: 'glass',
      demo: () => (
        <GlassMenu label="Game" className="ui-demo-menu">
          <GlassMenuItem>
            <Icon name="settings" /> Settings
          </GlassMenuItem>
          <GlassMenuItem>
            <Icon name="versions" /> Versions
          </GlassMenuItem>
          <GlassMenuItem>
            <Icon name="signOut" /> Leave game
          </GlassMenuItem>
        </GlassMenu>
      ),
    },
  ],
};
