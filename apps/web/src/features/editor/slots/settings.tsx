import { useState } from 'react';

import { thingOf, type EditorCategory } from '@ogm/contracts/browser';

import { LayoutButtons, LayoutName, SavedLayouts } from '../fights/SavedLayouts';
import { PlayAnswerRow } from '../play/PlayAnswer';
import { ButtonRow, PanelButton } from '../settings/ButtonRow';
import { SettingsList } from '../settings/SettingsList';
import { TestRows } from '../settings/TestRows';
import { SearchAssets } from '../SearchAssets';
import { useEditorShell } from '../shell';
import { showsTests } from '../test-values';

/** The gear of a category (V2SettingsArena.dc.html, its Landscape, and V2SettingsMap.dc.html). */
export default function Settings({ category }: { category: EditorCategory }) {
  const { arena } = useEditorShell().editor;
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
      <PlayAnswerRow />
      {showsTests(category, arena?.tests) ? <TestRows /> : null}
      <SettingsList controls={category.settings?.controls ?? []} actions={category.settings?.actions}>
        {category.canvas === 'arena' ? (
          <>
            <ResetAndClear />
            {/* Its key gives the button the focus back when the name is closed. */}
            <LayoutButtons key={layouts.open} focus={layouts.focus} onOpen={(open) => setLayouts({ open })} />
          </>
        ) : null}
      </SettingsList>
    </>
  );
}

/** Reset layout puts what is placed back where the creator placed it; Clear all takes it out. */
function ResetAndClear() {
  const { arena, session } = useEditorShell().editor;
  if (!arena) return null;
  const busy = session.readOnly || arena.pending > 0 || arena.recoveryRequired;
  return (
    <ButtonRow>
      <PanelButton tone="ghost" disabled={busy || !arena.active} onClick={arena.reset}>
        Reset layout
      </PanelButton>
      <PanelButton
        tone="ghost"
        disabled={busy || !arena.available || arena.layout.every((entry) => thingOf(entry).locked)}
        onClick={arena.clear}
      >
        Clear all
      </PanelButton>
    </ButtonRow>
  );
}
