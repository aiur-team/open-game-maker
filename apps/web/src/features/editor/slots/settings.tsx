import { useState } from 'react';

import type { EditorCategory } from '@ogm/contracts/browser';

import { LayoutButtons, LayoutName, SavedLayouts } from '../fights/SavedLayouts';
import { ButtonRow, PanelButton } from '../settings/ButtonRow';
import { SettingsList } from '../settings/SettingsList';
import { SearchAssets } from '../SearchAssets';
import { useEditorShell } from '../shell';

/** The gear of a category (V2SettingsArena.dc.html, its Landscape, and V2SettingsMap.dc.html). */
export default function Settings({ category }: { category: EditorCategory }) {
  const [layouts, setLayouts] = useState<{ open?: 'load' | 'save'; focus?: 'load' | 'save' }>({});
  const close = () => setLayouts(({ open }) => ({ focus: open }));
  /* The boards' settings of the Arena and the Map. */
  const search = category.canvas ? <SearchAssets path={[]} /> : null;
  if (layouts.open === 'load')
    return (
      <>
        {search}
        <SavedLayouts onClose={close} />
      </>
    );
  return (
    <>
      {search}
      {layouts.open === 'save' ? <LayoutName onClose={close} /> : null}
      <SettingsList controls={category.settings?.controls ?? []} actions={category.settings?.actions}>
        {category.canvas === 'arena' ? (
          <>
            <ResetLayout />
            {/* Its key gives the button the focus back when the name is closed. */}
            <LayoutButtons key={layouts.open} focus={layouts.focus} onOpen={(open) => setLayouts({ open })} />
          </>
        ) : null}
      </SettingsList>
    </>
  );
}

/** Puts what is placed in the arena back where the creator placed it. */
function ResetLayout() {
  const { arena, session } = useEditorShell().editor;
  if (!arena) return null;
  return (
    <ButtonRow>
      <PanelButton
        tone="ghost"
        disabled={session.readOnly || !arena.active || arena.pending > 0 || arena.recoveryRequired}
        onClick={arena.reset}
      >
        Reset layout
      </PanelButton>
    </ButtonRow>
  );
}
