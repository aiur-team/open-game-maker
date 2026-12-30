import { useEffect } from 'react';

import { lazyScreen } from '../../app/lazy-screen';
import { LoadingLine } from '../../components/LoadingLine';

const script = () => import('./editor-script');
const line = <LoadingLine />;

/* The editor and the map maker say that they are on the way; what lies over the game comes with them. */
export const GameEditor = lazyScreen(script, 'GameEditor', line);
export const MapEditor = lazyScreen(script, 'MapEditor', line);
export const ReplayControls = lazyScreen(script, 'ReplayControls', null);
export const SceneStrip = lazyScreen(script, 'SceneStrip', null);
export const AssetLibrary = lazyScreen(script, 'AssetLibrary', null);
export const GizmoOverlay = lazyScreen(script, 'GizmoOverlay', null);
export const ReapplyCard = lazyScreen(script, 'ReapplyCard', null);

const parts = [GameEditor, MapEditor, ReplayControls, SceneStrip, AssetLibrary, GizmoOverlay, ReapplyCard];

/** Fetches the editor ahead (#4977). A page that only plays never asks for it. */
export async function loadEditor(): Promise<void> {
  await Promise.all(parts.map((part) => part.load()));
}

/** Fetches it once `wanted`: when the page opens for editing, or when the running game may be edited next. */
export function useEditorAhead(wanted: boolean): void {
  useEffect(() => {
    if (wanted) void loadEditor().catch(() => {});
  }, [wanted]);
}
