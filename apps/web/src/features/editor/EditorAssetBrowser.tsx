import { useEffect, useRef, type ComponentProps } from 'react';

import { AssetBrowser } from '../../components/asset-browser/AssetBrowser';
import { GlassSheet } from '../../components/glass';
import { EditorAssetPickerOverlay } from './EditorAssetPickerOverlay';
import type { EditorGame } from './UiLibraryPanel';
import './editor.css';

/* One sheet at a time. On a wide screen the panel beside it stays in reach, so another one can be opened from there. */
let closeOpenSheet: (() => void) | undefined;

function useOnlySheet(onClose: () => void) {
  const latest = useRef(onClose);
  latest.current = onClose;
  useEffect(() => {
    const close = () => latest.current();
    closeOpenSheet?.();
    closeOpenSheet = close;
    return () => {
      if (closeOpenSheet === close) closeOpenSheet = undefined;
    };
  }, []);
}

/**
 * The shared asset browser on a sheet over the running game (ABEditorPicks.dc.html), for every editor screen that needs
 * assets. The caller gives its last step: `pick` fills a slot of the game, `onAttach` sends the assets to the chat.
 */
export function EditorAssetBrowser({
  label = 'Add assets',
  gameId,
  game,
  opener,
  host = document.body,
  grab = false,
  onClose,
  ...browser
}: Omit<ComponentProps<typeof AssetBrowser>, 'surface' | 'use' | 'game'> & {
  /** What the assets are for. */
  label?: string;
  gameId: string;
  game?: EditorGame;
  opener?: HTMLButtonElement;
  host?: HTMLElement;
  /** The board's handle, for Editor v2. */
  grab?: boolean;
  onClose(): void;
}) {
  useOnlySheet(onClose);
  return (
    <EditorAssetPickerOverlay browser opener={opener} host={host} onClose={onClose}>
      <GlassSheet placement="bottom" className="editor-asset-browser" role="region" aria-label={label}>
        {grab ? <div className="editor-asset-browser-grab" aria-hidden="true" /> : null}
        <AssetBrowser
          {...browser}
          surface="picks"
          use="in-game"
          game={{ id: gameId, name: game?.title ?? 'Game', image: game?.coverUrl }}
        />
      </GlassSheet>
    </EditorAssetPickerOverlay>
  );
}
