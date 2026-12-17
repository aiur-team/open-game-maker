import { useEffect, useRef, useState } from 'react';
import { navigateAssetFrame } from '@gm/host';
import { GlassButton } from '../../components/glass';
import { GlassDevPanel } from '../../components/glass/GlassDevPanel';
import { apiUrl } from '../../lib/api/origin';
import type { GameMetadata } from './api';
import './ui-library-panel.css';

export type EditorGame = Pick<GameMetadata, 'id' | 'title' | 'coverUrl' | 'uiLibrary' | 'uiLibraryBuildId'>;
export type UiLibraryGallery = { gamesOrigin: string; gameId: string; buildId: string; path: string; title: string };

/** The game's declared component gallery, when the API returned one for a build this viewer may open. */
export function uiLibraryGallery(game: EditorGame | undefined): UiLibraryGallery | undefined {
  const gamesOrigin = import.meta.env.VITE_GAMES_ORIGIN ?? 'http://127.0.0.1:10000';
  return game?.uiLibrary && game.uiLibraryBuildId
    ? { gamesOrigin, gameId: game.id, buildId: game.uiLibraryBuildId, path: game.uiLibrary, title: game.title }
    : undefined;
}

/** The editor rail's picks with UI after Map and Arena, as on the approved board. */
export function withUiPick<T extends { id: string }>(picks: readonly T[], gallery?: UiLibraryGallery) {
  // The rail's order puts Map and Arena first.
  const at = picks.filter((pick) => pick.id === 'map' || pick.id === 'arena').length;
  const ui = gallery ? [{ id: 'ui' as const }] : [];
  return [...picks.slice(0, at), ...ui, ...picks.slice(at)];
}

/** The editor's UI pick panel (approved board EditorUiLibrary.dc.html): the gallery in a scrollable viewport. */
export function UiLibraryPanel({ gallery, onClose }: { gallery: UiLibraryGallery; onClose(): void }) {
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<'loading' | 'gallery' | 'error'>('loading');
  const viewport = useRef<HTMLDivElement>(null);
  const { gamesOrigin, gameId, buildId, path, title } = gallery;
  useEffect(() => {
    setStatus('loading');
    const frame = document.createElement('iframe');
    frame.className = 'ui-library-frame';
    frame.title = `${title} UI component gallery`;
    frame.setAttribute('sandbox', 'allow-scripts');
    let navigation: ReturnType<typeof navigateAssetFrame> | undefined;
    let current = true;
    try {
      // Same session-checked asset path as the game frame; the bootstrap opens the gallery instead of index.html.
      navigation = navigateAssetFrame(frame, {
        gamesOrigin,
        gameId,
        buildId,
        params: new URLSearchParams({ uiLibrary: path }),
        assetApiUrl: apiUrl,
      });
      viewport.current?.append(frame);
      void navigation.connected.then((connected) => {
        if (current) setStatus(connected ? 'gallery' : 'error');
      });
    } catch {
      setStatus('error');
    }
    return () => {
      current = false;
      navigation?.dispose();
      frame.remove();
    };
  }, [gamesOrigin, gameId, buildId, path, title, attempt]);
  return (
    <GlassDevPanel title="UI" changed={0} className="dev-panel ui-library-panel" onCollapse={onClose}>
      <div
        ref={viewport}
        className="ui-library-viewport"
        tabIndex={0}
        aria-label="UI component gallery, scroll to browse"
        hidden={status !== 'gallery'}
      />
      {status === 'loading' && (
        <div className="ui-library-loading" role="status">
          <p>Loading UI…</p>
          <div className="line" />
          <div className="pair">
            <div className="tile" />
            <div className="tile" />
          </div>
          <div className="line short" />
          <div className="pair">
            <div className="tile" />
            <div className="tile" />
          </div>
        </div>
      )}
      {status === 'error' && (
        <div className="ui-library-error" role="alert">
          <p>Could not load the UI library.</p>
          <GlassButton
            size="sm"
            onClick={() => {
              // The button leaves with the error state; focus returns to the UI pick, as on the board.
              document.querySelector<HTMLElement>('.dev-panel-host .ogm-editor-pick[aria-label="UI"]')?.focus();
              setAttempt((value) => value + 1);
            }}
          >
            Try again
          </GlassButton>
        </div>
      )}
    </GlassDevPanel>
  );
}
