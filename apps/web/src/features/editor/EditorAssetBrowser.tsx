import { useEffect, useRef, type ComponentProps, type ReactNode, type Ref } from 'react';

import { AssetBrowser } from '../../components/asset-browser/AssetBrowser';
import { GlassSheet } from '../../components/glass';
import { AssetBrowserCarryContext, type AssetBrowserCarry } from '../../components/glass/asset-browser/carry';
import { EditorAssetOverlay } from './EditorAssetOverlay';
import { usePanelHeight } from './shell/panel-height';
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
  loading,
  onClose,
  beside,
  cards,
  tools,
  carry,
  ...browser
}: Omit<ComponentProps<typeof AssetBrowser>, 'surface' | 'use' | 'game'> & {
  /** What the assets are for. */
  label?: string;
  gameId: string;
  game?: EditorGame;
  opener?: HTMLButtonElement;
  host?: HTMLElement;
  /** Shows the sheet, with its way back, before the browser can start. */
  loading?: boolean;
  onClose(): void;
  /** In the right panel's place instead of on a sheet. */
  beside?: boolean;
  /** The element the cards are in. */
  cards?: Ref<HTMLDivElement>;
  /** Before the button that closes it. */
  tools?: ReactNode;
  /** Carries an asset's picture out of the browser, such as into a room of the game. */
  carry?: AssetBrowserCarry;
}) {
  useOnlySheet(onClose);
  const height = usePanelHeight({ onFold: onClose });
  return (
    <EditorAssetOverlay opener={opener} host={host} beside={beside} onClose={onClose}>
      <GlassSheet
        placement="bottom"
        className={beside ? 'editor-asset-browser beside' : 'editor-asset-browser'}
        role="region"
        aria-label={label}
        {...(beside ? {} : height)}
      >
        {beside ? null : <div className="editor-asset-browser-grab" aria-hidden="true" />}
        {tools}
        {/* The browser takes its selection when it starts, so it waits for a slot to learn what it holds. */}
        {loading ? (
          <p role="status">Loading assets…</p>
        ) : (
          <div ref={cards} className="editor-asset-browser-cards">
            <AssetBrowserCarryContext value={carry}>
              <AssetBrowser
                {...browser}
                surface="picks"
                use="in-game"
                game={{ id: gameId, name: game?.title ?? 'Game', image: game?.coverUrl }}
              />
            </AssetBrowserCarryContext>
          </div>
        )}
      </GlassSheet>
    </EditorAssetOverlay>
  );
}
