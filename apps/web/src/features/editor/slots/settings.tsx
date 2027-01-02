import { useState, type ReactNode } from 'react';

import { thingOf, type EditorCategory } from '@ogm/contracts/browser';

import { LayoutName, LoadLayout, SavedLayouts, SaveLayout } from '../fights/SavedLayouts';
import { PlayAnswerRow } from '../play/PlayAnswer';
import { ButtonRow, PanelButton } from '../settings/ButtonRow';
import { DefaultControls } from '../settings/DefaultControls';
import { SettingsList } from '../settings/SettingsList';
import { TestRows } from '../settings/TestRows';
import { SearchAssets } from '../SearchAssets';
import { useEditorShell } from '../shell';
import { showsTests } from '../test-values';

/** The gear of a category (V2SettingsArena.dc.html, its Landscape, and V2SettingsMap.dc.html). */
export default function Settings({ category, grid }: { category: EditorCategory; grid?: ReactNode }) {
  const { editor, hasDefaultControls } = useEditorShell();
  const { arena } = editor;
  const isArena = category.canvas === 'arena';
  const [layouts, setLayouts] = useState<{ open?: 'load' | 'save'; focus?: 'load' | 'save' }>({});
  const layoutButton = (what: 'load' | 'save') => ({
    autoFocus: layouts.focus === what,
    onClick: () => setLayouts({ open: what }),
  });
  const close = () => setLayouts(({ open }) => ({ focus: open }));
  /* The boards' settings of the Arena and the Map. */
  const search = category.canvas ? <SearchAssets path={[]} /> : null;
  if (layouts.open === 'load')
    return (
      <>
        {search}
        <SavedLayouts onClose={close} />
        {grid}
      </>
    );
  return (
    <>
      {search}
      {layouts.open === 'save' ? <LayoutName onClose={close} /> : null}
      <PlayAnswerRow />
      {showsTests(category, arena?.tests) ? <TestRows /> : null}
      <SettingsList
        id={`${category.id}/settings`}
        {...(category.settings ?? { controls: [] })}
        grid={grid}
        isGridBelow={isArena}
        hasColours={category.canvas !== undefined}
        designer={hasDefaultControls ? <DefaultControls /> : undefined}
      >
        {/* Their key gives the button the focus back when what it opened is closed. */}
        {isArena ? (
          <>
            <ButtonRow>
              <ResetLayout />
              <ClearAll />
            </ButtonRow>
            <ButtonRow>
              <LoadLayout key={`load ${layouts.open}`} {...layoutButton('load')} />
              <SaveLayout key={`save ${layouts.open}`} {...layoutButton('save')} />
            </ButtonRow>
          </>
        ) : null}
      </SettingsList>
    </>
  );
}

function useLayout() {
  const { arena, session } = useEditorShell().editor;
  return { arena, busy: !arena || session.readOnly || arena.pending > 0 || arena.recoveryRequired };
}

/** Puts what is placed back where the creator placed it. */
function ResetLayout() {
  const { arena, busy } = useLayout();
  return (
    <PanelButton tone="ghost" disabled={busy || !arena?.active} onClick={arena?.reset}>
      Reset layout
    </PanelButton>
  );
}

/** Takes out what is placed. */
function ClearAll() {
  const { arena, busy } = useLayout();
  return (
    <PanelButton
      tone="ghost"
      disabled={busy || !arena?.available || arena.layout.every((entry) => thingOf(entry).locked)}
      onClick={arena?.clear}
    >
      Clear all
    </PanelButton>
  );
}
