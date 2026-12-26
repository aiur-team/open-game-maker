import type { EditorCategory } from '@ogm/contracts/browser';

import { ButtonRow, PanelButton } from '../settings/ButtonRow';
import { SettingsList } from '../settings/SettingsList';
import { SearchAssets } from '../SearchAssets';
import { useEditorShell } from '../shell';

/** The gear of a category (V2SettingsArena.dc.html, its Landscape, and V2SettingsMap.dc.html). */
export default function Settings({ category }: { category: EditorCategory }) {
  return (
    <>
      {/* The boards' settings of the Arena and the Map. */}
      {category.canvas ? <SearchAssets path={[]} /> : null}
      <SettingsList controls={category.settings?.controls ?? []} actions={category.settings?.actions}>
        {category.canvas === 'arena' ? <ResetLayout /> : null}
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
