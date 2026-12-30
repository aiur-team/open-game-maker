import { useEffect, useRef, type ComponentProps, type RefObject } from 'react';
import { create } from 'zustand';

import type { SceneDoc } from '@ogm/contracts/browser';

import type { PagePoint } from '../canvas-view';
import type { TileRef } from './edit';
import type { MapCanvas } from './MapCanvas';
import type { Inset } from './opening-view';
import type { MapPack, Point, SceneDrawPiece } from './pack';

/** Map pixel → screen pixel: `screen = map * scale + offset`. */
export type View = { scale: number; x: number; y: number };
/** What is drawn now, back to front, and the piece on top at a point of the map. */
type Drawn = { pieces: readonly SceneDrawPiece[]; pick(point: Point): TileRef | undefined };
export type MapOnPage = {
  canvas: HTMLCanvasElement;
  pack: MapPack;
  scene: string;
  view: View;
  fit: string;
  drawn(): Drawn;
};

type Canvas = ComponentProps<typeof MapCanvas>;
/** What takes the presses on the map from its own tools. */
export type MapPresses = Pick<Canvas, 'onPress' | 'onDrag' | 'onRelease' | 'onCancel' | 'onHover'>;
/** The editor's own tools on the map. */
export type MapTools = {
  presses: MapPresses;
  inset: Inset;
  /** The editor's Undo and Redo are for the steps of the scene. */
  undoes: boolean;
};

type OpenMap = {
  /** The map as it is on the page now. Without it no map is open. */
  map?: MapOnPage;
  selection: readonly TileRef[];
  /** The scene as it would be with the pieces in the creator's hand, and those. */
  held?: { doc: SceneDoc; refs: readonly TileRef[] };
  tools?: MapTools;
  /** What the bars covered when the scene opened, on this shape of screen. */
  opening?: { of: string; inset: Inset };
  /** The view as it was before a play from a cell, for the same map on the same space. */
  back?: { fit: string; view: View };
  /** The card in the creator's hand. */
  hand?: { presses: MapPresses; putDown(): void };
};

/** The open map scene, as the editor around it needs it. */
export const useOpenMap = create<OpenMap>()(() => ({ selection: [] }));

/** The view this map had before a play from one of its cells. */
export const cameBack = (fit: string): View | undefined => {
  const { back } = useOpenMap.getState();
  return back?.fit === fit ? back.view : undefined;
};

export const selectPieces = (selection: readonly TileRef[]) => useOpenMap.setState({ selection });

/** The selected pieces, for as long as their scene is open. */
export function useSelectedPieces() {
  useEffect(() => () => selectPieces([]), []);
  return useOpenMap((open) => open.selection);
}

/** Keeps where the map is on the page, and what is on it. `fit` is what the view was fitted to. */
export function useMapOnPage(
  canvas: RefObject<HTMLCanvasElement | null>,
  pack: MapPack,
  { doc: { scene }, view, fit }: { doc: SceneDoc; view: View | undefined; fit: string },
  drawn: Drawn,
): void {
  const latest = useRef(drawn);
  latest.current = drawn;
  useEffect(() => {
    if (!canvas.current || !view) return;
    useOpenMap.setState({ map: { canvas: canvas.current, pack, scene, view, fit, drawn: () => latest.current } });
    if (useOpenMap.getState().back?.view === view) useOpenMap.setState({ back: undefined });
  }, [canvas, pack, scene, view, fit]);
  useEffect(() => () => useOpenMap.setState({ map: undefined, held: undefined }), []);
}

export function mapPoint(canvas: HTMLCanvasElement, view: View, { x, y }: PagePoint): Point {
  const { left, top } = canvas.getBoundingClientRect();
  return { x: (x - left - view.x) / view.scale, y: (y - top - view.y) / view.scale };
}

export function pagePoint({ canvas, view }: Pick<MapOnPage, 'canvas' | 'view'>, { x, y }: Point): PagePoint {
  const { left, top } = canvas.getBoundingClientRect();
  return { x: left + view.x + x * view.scale, y: top + view.y + y * view.scale };
}
