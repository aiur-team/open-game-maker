import { useState } from 'react';

import { Icon } from '../../../../components/Icon';
import { GlassButton, GlassDialog, GlassMenu, GlassMenuItem, GlassSheet, GlassTag } from '../../../../components/glass';
import { SaveSheetDemo } from '../SaveSheetDemo';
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
      rule: 'Modal with focus trap and focus return. Use placement="fullscreen" for a full-screen view, and variant="page" for a page of its own copied from a canvas board. Never build a modal on components/Dialog directly.',
      importLine: lib('GlassDialog'),
      exports: ['GlassDialog'],
      material: 'glass',
      demo: () => <DialogDemo />,
    },
    {
      id: 'glass-sheet',
      name: 'GlassSheet',
      status: 'preferred',
      rule: 'Inset panel or phone tray (placement="bottom"). Supply modalTitleId when the sheet manages its own modal keyboard navigation.',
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
      id: 'glass-save-slots',
      name: 'Glass save slots, history and recovery',
      status: 'use',
      rule: 'Show save slots and earlier revisions over live play. Recovery uses a content-sized sheet and entries without a manual save action.',
      importLine: lib('GlassSaveSheet', 'GlassSaveSlot', 'GlassSaveHistory', 'GlassSaveEntry', 'GlassSaveButton'),
      exports: ['GlassSaveSheet', 'GlassSaveSlot', 'GlassSaveHistory', 'GlassSaveEntry', 'GlassSaveButton'],
      material: 'glass',
      demo: () => <SaveSheetDemo />,
    },
    {
      id: 'glass-menu',
      name: 'GlassMenu + GlassMenuItem',
      status: 'preferred',
      rule: 'Each action is a row button. Studio menus use the flat Glass row with a hairline edge. Use layout="list" to group divided rows inside a single list card.',
      importLine: lib('GlassMenu', 'GlassMenuItem'),
      exports: ['GlassMenu', 'GlassMenuItem'],
      material: 'glass',
      demo: () => (
        <div className="ui-demo-stack">
          <GlassMenu label="Game" className="ui-demo-menu">
            <GlassMenuItem className="ogm-studio-menu-item">
              <Icon name="menuActivity" className="ogm-menu-activity-icon" /> Activity
              <GlassTag className="ogm-menu-count" aria-hidden="true">
                3
              </GlassTag>
            </GlassMenuItem>
            <GlassMenuItem className="ogm-studio-menu-item">
              <Icon name="menuSettings" /> Settings
            </GlassMenuItem>
            <GlassMenuItem className="ogm-studio-menu-item">
              <Icon name="menuAdmin" /> Admin
            </GlassMenuItem>
            <GlassMenuItem className="ogm-studio-menu-item ogm-menu-danger">
              <Icon name="menuSignOut" /> Sign out
            </GlassMenuItem>
          </GlassMenu>
          <GlassMenu label="Users" layout="list">
            <GlassMenuItem>Ari</GlassMenuItem>
            <GlassMenuItem>Kim</GlassMenuItem>
          </GlassMenu>
        </div>
      ),
    },
  ],
};
