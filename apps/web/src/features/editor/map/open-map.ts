import { useEffect, type ComponentProps, type RefObject } from 'react';
import { create } from 'zustand';

import type { PagePoint } from '../canvas-view';
import type { TileRef } from './edit';
import type { MapCanvas } from './MapCanvas';
import type { MapPack, Point } from './pack';

/** Map pixel → screen pixel: `screen = map * scale + offset`. */
export type View = { scale: number; x: number; y: number };
export type MapOnPage = { canvas: HTMLCanvasElement; pack: MapPack; view: View };

type OpenMap = {
  /** The map as it is on the page now. Without it no map is open. */
  map?: MapOnPage;
  selection?: TileRef;
  /** The card in the creator's hand. It takes the presses on the map from the map's own tools. */
  hand?: {
    presses: Pick<ComponentProps<typeof MapCanvas>, 'onPress' | 'onDrag' | 'onRelease' | 'onCancel' | 'onHover'>;
    putDown(): void;
  };
};

/** The open map scene, as the editor around it needs it. */
export const useOpenMap = create<OpenMap>()(() => ({}));

export const selectPiece = (selection?: TileRef) => useOpenMap.setState({ selection });

/** The selected piece, for as long as its scene is open. */
export function useSelectedPiece() {
  useEffect(() => () => selectPiece(), []);
  return [useOpenMap((open) => open.selection), selectPiece] as const;
}

/** Keeps where the map is on the page. */
export function useMapOnPage(canvas: RefObject<HTMLCanvasElement | null>, pack: MapPack, view: View | undefined): void {
  useEffect(() => {
    if (canvas.current && view) useOpenMap.setState({ map: { canvas: canvas.current, pack, view } });
  }, [canvas, pack, view]);
  useEffect(() => () => useOpenMap.setState({ map: undefined }), []);
}

export function mapPoint(canvas: HTMLCanvasElement, view: View, { x, y }: PagePoint): Point {
  const { left, top } = canvas.getBoundingClientRect();
  return { x: (x - left - view.x) / view.scale, y: (y - top - view.y) / view.scale };
}

export function pagePoint({ canvas, view }: MapOnPage, { x, y }: Point): PagePoint {
  const { left, top } = canvas.getBoundingClientRect();
  return { x: left + view.x + x * view.scale, y: top + view.y + y * view.scale };
}
