import { useEffect, type ComponentProps } from 'react';

import type { GameManifest } from '@ogm/contracts/browser';

import { GlassEditorPick, GlassEditorPicks } from '../../components/glass/GlassDevPanel';
import type { ArenaControls } from './arena';
import { useArenaButtonFocus } from './ArenaPanel';
import { usePanelNavigation } from './panel-navigation';
import { ToolBar } from './Tools';

type Panel = NonNullable<GameManifest['editorPanels']>[number];
export type DevPanelPick = Panel['id'] | 'ui' | 'settings';

function ArenaPick({ focusable, ...props }: ComponentProps<typeof GlassEditorPick> & { focusable: boolean }) {
  const focus = useArenaButtonFocus(focusable, true);
  return <GlassEditorPick {...props} {...focus} />;
}

/** The left of the panel editor: its panels, and beside them the game's tools with the gear for the game's settings. */
export function DevPanelNav({
  picks,
  selected,
  onSelect,
  arena,
  chatDisabledReason,
  tools,
  settings,
}: {
  picks: readonly (Panel | { id: 'ui' })[];
  selected?: DevPanelPick;
  onSelect(id?: DevPanelPick): void;
  arena?: ArenaControls;
  chatDisabledReason?: string;
  tools?: Omit<ComponentProps<typeof ToolBar>, 'children'>;
  settings: boolean;
}) {
  const navigation = usePanelNavigation();
  const { chatOpen } = navigation;
  const toolsOnly = picks.length === 0;
  /* Without panels the chat opens from its own bubble, in the settings' place. */
  useEffect(() => {
    if (chatOpen && toolsOnly) onSelect(undefined);
  }, [chatOpen, toolsOnly, onSelect]);
  const pickProps = (id: DevPanelPick) => ({
    id,
    selected: id === selected,
    onClick: () => {
      if (id !== 'arena' || selected === 'arena') arena?.close();
      navigation.closeChat();
      if (id === 'map') {
        onSelect(undefined);
        navigation.map();
      } else {
        navigation.closeMap();
        onSelect(id === selected ? undefined : id);
      }
    },
  });
  return (
    <div className={`dev-panel-nav${toolsOnly ? ' is-tools' : ''}`}>
      {!toolsOnly ? (
        <GlassEditorPicks className="dev-panel-picks">
          {picks.map((item) =>
            item.id === 'arena' && item.arena && arena ? (
              <ArenaPick key={item.id} {...pickProps(item.id)} focusable={!arena.focusSuspended} />
            ) : (
              <GlassEditorPick key={item.id} {...pickProps(item.id)} />
            ),
          )}
          <GlassEditorPick
            id="chat"
            disabled={Boolean(chatDisabledReason)}
            title={chatDisabledReason}
            onClick={() => {
              arena?.close();
              onSelect(undefined);
              navigation.closeMap();
              navigation.chat();
            }}
          />
        </GlassEditorPicks>
      ) : null}
      {tools ? <ToolBar {...tools}>{settings ? <GlassEditorPick {...pickProps('settings')} /> : null}</ToolBar> : null}
    </div>
  );
}
