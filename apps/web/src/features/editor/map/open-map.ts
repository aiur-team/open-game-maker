import { useEffect, useRef, type ComponentProps, type RefObject } from 'react';
import { create } from 'zustand';

import type { SceneDoc } from '@ogm/contracts/browser';

import type { PagePoint } from '../canvas-view';
import type { TileRef } from './edit';
import type { MapCanvas } from './MapCanvas';
import type { MapPack, Point } from './pack';

/** Map pixel → screen pixel: `screen = map * scale + offset`. */
export type View = { scale: number; x: number; y: number };
export type MapOnPage = {
  canvas: HTMLCanvasElement;
  pack: MapPack;
  view: View;
  /** The piece on top at a point of the map. */
  pick(point: Point): TileRef | undefined;
};
/** What takes the presses on the map from its own tools. */
export type MapPresses = Pick<
  ComponentProps<typeof MapCanvas>,
  'onPress' | 'onDrag' | 'onRelease' | 'onCancel' | 'onHover'
>;

type OpenMap = {
  /** The map as it is on the page now. Without it no map is open. */
  map?: MapOnPage;
  selection: readonly TileRef[];
  /** The scene as it would be with the pieces in the creator's hand, and those. */
  held?: { doc: SceneDoc; refs: readonly TileRef[] };
  /** The editor's tools, where they are on the map. Undo and Redo are for the scene's steps then, unless it says no. */
  tools?: { presses: MapPresses; undoes: boolean };
  /** The card in the creator's hand. */
  hand?: { presses: MapPresses; putDown(): void };
};

/** The open map scene, as the editor around it needs it. */
export const useOpenMap = create<OpenMap>()(() => ({ selection: [] }));

export const selectPieces = (selection: readonly TileRef[]) => useOpenMap.setState({ selection });

/** The selected pieces, for as long as their scene is open. */
export function useSelectedPieces() {
  useEffect(() => () => selectPieces([]), []);
  return useOpenMap((open) => open.selection);
}

/** Keeps where the map is on the page. */
export function useMapOnPage(
  canvas: RefObject<HTMLCanvasElement | null>,
  pack: MapPack,
  view: View | undefined,
  pick: MapOnPage['pick'],
): void {
  const latest = useRef(pick);
  latest.current = pick;
  useEffect(() => {
    if (!canvas.current || !view) return;
    useOpenMap.setState({ map: { canvas: canvas.current, pack, view, pick: (point) => latest.current(point) } });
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
