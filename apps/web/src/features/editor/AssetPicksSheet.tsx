import type { ComponentProps } from 'react';
import { createPortal } from 'react-dom';

import { AssetBrowser } from '../../components/asset-browser/AssetBrowser';
import { CatalogueIcon, GlassOrb, GlassSheet } from '../../components/glass';
import type { EditorGame } from './UiLibraryPanel';
import './editor.css';

type Browser = ComponentProps<typeof AssetBrowser>;

/** The shared asset browser over the stage (ABEditorPicks), for approving the catalogue's assets or asking about them. */
export function AssetPicksSheet({
  gameId,
  game,
  host = document.body,
  grab = false,
  onClose,
  ...browser
}: {
  gameId: string;
  game?: EditorGame;
  host?: HTMLElement;
  /** The board's handle, for Editor v2. */
  grab?: boolean;
  onClose(): void;
} & Pick<Browser, 'initialPath' | 'initialPacks' | 'initialScope' | 'onAttach' | 'readOnly'>) {
  return createPortal(
    <div
      className="editor-asset-browser-overlay"
      data-editor-asset-overlay
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        event.stopPropagation();
        onClose();
      }}
    >
      <GlassOrb className="editor-asset-browser-back" aria-label="Back to the editor" autoFocus onClick={onClose}>
        <CatalogueIcon name="back" size={18} />
      </GlassOrb>
      <GlassSheet placement="bottom" className="editor-asset-browser" role="region" aria-label="Add assets">
        {grab ? <div className="editor-asset-browser-grab" aria-hidden="true" /> : null}
        <AssetBrowser
          surface="picks"
          game={{ id: gameId, name: game?.title ?? 'Game', image: game?.coverUrl }}
          use="in-game"
          {...browser}
        />
      </GlassSheet>
    </div>,
    host,
  );
}
