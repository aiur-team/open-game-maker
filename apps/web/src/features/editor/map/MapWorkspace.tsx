import { useCallback, useState, type ComponentProps } from 'react';
import type { EditorLibrary } from '@ogm/contracts/browser';

import { GlassButton, GlassDevPanel } from '../../../components/glass';
import { EMPTY_LIBRARY, libraryThumbUrl, useEditorLibrary } from '../library/use-editor-library';
import { MapEditor } from './MapEditor';
import { MapPicks } from './MapPicks';
import './map-editor.css';

export function MapWorkspace({
  gameId,
  scene,
  browse,
  ...editor
}: Omit<ComponentProps<typeof MapEditor>, 'scene' | 'catalogue'> & { scene: string | null; browse: boolean }) {
  const { data, isPending } = useEditorLibrary(gameId, browse || scene !== null);
  return (
    <>
      {browse && <MapLibraryPanel gameId={gameId} library={data ?? EMPTY_LIBRARY} loading={isPending} />}
      {scene !== null && <MapEditor {...editor} gameId={gameId} scene={scene} catalogue={data} />}
    </>
  );
}

/** Browse the game's assets while choosing which scene to edit. */
function MapLibraryPanel({ gameId, library, loading }: { gameId: string; library: EditorLibrary; loading: boolean }) {
  const [armed, setArmed] = useState<string>();
  const thumbnail = useCallback((id: string) => libraryThumbUrl(gameId, id), [gameId]);
  return (
    <GlassDevPanel
      layout="map"
      title="Map"
      className="map-library-panel"
      footer={
        <>
          <GlassButton size="sm" tone="ghost" disabled>
            Undo
          </GlassButton>
          <GlassButton size="sm" tone="go" disabled>
            Save map
          </GlassButton>
        </>
      }
    >
      <MapPicks library={library} thumbnail={thumbnail} loading={loading} armed={armed} onPick={setArmed} />
    </GlassDevPanel>
  );
}
