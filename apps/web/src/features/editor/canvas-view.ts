import { useEffect, useRef, type CSSProperties } from 'react';
import { create } from 'zustand';

import type { ArenaControls } from './arena';
import { normalizeFramePoint, type NormalizedPoint } from './canvas';
import type { GameFrameController } from './frame';
import { useEditorShell, type EditorSize } from './shell';

/** In page pixels, as pointer events give it. */
export type PagePoint = { x: number; y: number };

type CanvasView = {
  /** Hand's pan of the game's picture in pixels, and its zoom. */
  x: number;
  y: number;
  zoom: number;
  /** The game moves its own camera for Hand, and has this zoom now. Its places and its picture then need no moving. */
  inGame?: number;
  /** Where each placed thing stands, as 0..1 of the picture. A thing out of view has no place. */
  places: ReadonlyMap<string, NormalizedPoint>;
  /** Things in the creator's hand, this many pixels from their places. */
  held?: { ids: readonly string[]; x: number; y: number };
  /** Each tap of Select adds a thing to what is selected, or takes it away. */
  adding?: boolean;
  /** The one thing that was picked in the list of what is placed: its values wait until it is pressed again. */
  listed?: string;
  /** What is in hand would be deleted here. */
  overTrash?: boolean;
  /** What is in hand cannot stand here. */
  refused?: boolean;
};

/** What is on the canvas now. The panel, the tool nav and the canvas are separate places of the one open editor. */
export const useCanvasView = create<CanvasView>()(() => ({ x: 0, y: 0, zoom: 1, places: new Map() }));

/** The boards' box around a thing (V2PlaceDrop, V2CellarArenaDesktop), which stands on the middle of its ring. */
export const BOX_PX: Record<EditorSize, number> = { portrait: 90, landscape: 90, desktop: 150 };
export const RING = 0.83;

export const pictureOf = (stage: HTMLElement | null | undefined) =>
  stage && (stage.querySelector('.game-frame') ?? stage).getBoundingClientRect();

/** A page point as 0..1 of the game's picture, wherever Hand has moved it. Nothing beside the picture. */
export function framePoint(stage: HTMLElement | null | undefined, { x, y }: PagePoint): NormalizedPoint | undefined {
  const picture = pictureOf(stage);
  if (!picture || x < picture.left || x > picture.right || y < picture.top || y > picture.bottom) return undefined;
  return normalizeFramePoint(x, y, picture);
}

/** A place in the picture moved by this many page pixels. */
export function movedPlace(stage: HTMLElement | null | undefined, place: NormalizedPoint, by: PagePoint) {
  const { width = 0, height = 0 } = pictureOf(stage) ?? {};
  return width && height ? { x: place.x + by.x / width, y: place.y + by.y / height } : place;
}

const keepPlaces = (ids: readonly string[]) => {
  const { places } = useCanvasView.getState();
  useCanvasView.setState({ places: new Map([...places].filter(([id]) => ids.includes(id))) });
};

/* The game follows one list. The canvas and another layer may each want things in it. */
const wanted = new Map<object, readonly string[]>();
const followedIds = () => [...new Set([...wanted.values()].flat())];

/** Keeps the places of these things as the game reports them; `watch` is the arena's while they are its things. */
export function useFollowed(
  frame: GameFrameController | undefined,
  ids: readonly string[],
  watch?: ArenaControls['watch'],
): void {
  const own = useRef({}).current;
  useEffect(() => {
    const stop = frame?.onThings?.((things) => {
      const places = new Map(useCanvasView.getState().places);
      for (const { id, x, y } of things) {
        if (typeof x === 'number' && typeof y === 'number') places.set(id, { x, y });
        else places.delete(id);
      }
      useCanvasView.setState({ places });
    });
    return () => {
      stop?.();
      wanted.delete(own);
      const others = followedIds();
      frame?.trackThings?.(others);
      keepPlaces(others);
    };
  }, [frame, own]);
  const list = JSON.stringify(ids);
  useEffect(() => {
    wanted.set(own, JSON.parse(list) as string[]);
    const ask = () => void frame?.trackThings?.(followedIds());
    ask();
    keepPlaces(followedIds());
    /* What the game refused to move stands where it was, and the game only reports what moves. */
    return watch?.((_layout, before) => {
      if (!before) ask();
    });
  }, [frame, list, watch, own]);
}

/** The style of the boards' `.ent` around a thing, inside a layer that fills the stage. Nothing while it is out of view. */
export function useThingBox(id: string | undefined): CSSProperties | undefined {
  const { size } = useEditorShell();
  const view = useCanvasView();
  const { places, held, inGame } = view;
  const { x, y, zoom } = inGame === undefined ? view : { x: 0, y: 0, zoom: 1 };
  const place = id === undefined ? undefined : places.get(id);
  if (id === undefined || !place) return undefined;
  const px = BOX_PX[size] * view.zoom;
  const by = held?.ids.includes(id) ? held : { x: 0, y: 0 };
  return {
    left: `calc(${place.x * zoom * 100}% + ${x + by.x - px / 2}px)`,
    /* The game can end above the bottom of the layer (glass-editor-board.css). */
    top: `calc(${place.y * zoom} * var(--edit-game-height, 100%) + ${y + by.y - px * RING}px)`,
    width: px,
    height: px,
  };
}

/** The boxes of the things in view, by their middles on the page. */
function boxes(stage: HTMLElement, size: EditorSize) {
  const { zoom, places } = useCanvasView.getState();
  const picture = pictureOf(stage)!;
  const px = BOX_PX[size] * zoom;
  return Array.from(places, ([id, place]) => ({
    id,
    reach: px / 2,
    x: picture.left + place.x * picture.width,
    y: picture.top + place.y * picture.height + (0.5 - RING) * px,
  }));
}

/** The thing whose box holds a page point; of several, or of those `among` them, the one whose middle is nearest. */
export function thingAt(stage: HTMLElement, point: PagePoint, size: EditorSize, among?: readonly string[]) {
  let nearest: { id: string; far: number } | undefined;
  for (const box of boxes(stage, size)) {
    if (among && !among.includes(box.id)) continue;
    const across = Math.abs(box.x - point.x);
    const down = Math.abs(box.y - point.y);
    const far = Math.hypot(across, down);
    if (across <= box.reach && down <= box.reach && far < (nearest?.far ?? Infinity)) nearest = { id: box.id, far };
  }
  return nearest?.id;
}

/** The thing whose middle is nearest a page point, and no further from it than `reach` pixels. */
export function thingNear(stage: HTMLElement, { x, y }: PagePoint, size: EditorSize, reach: number) {
  let nearest: { id: string; far: number } | undefined;
  for (const box of boxes(stage, size)) {
    const far = Math.hypot(box.x - x, box.y - y);
    if (far <= reach && far < (nearest?.far ?? Infinity)) nearest = { id: box.id, far };
  }
  return nearest?.id;
}

/** The middle of a thing in view, on the page. */
export function middleOf(stage: HTMLElement | null | undefined, id: string): PagePoint | undefined {
  const place = useCanvasView.getState().places.get(id);
  const picture = pictureOf(stage);
  return place && picture
    ? { x: picture.left + place.x * picture.width, y: picture.top + place.y * picture.height }
    : undefined;
}

/** Whether a point is in the rectangle between two others. */
export function isBetween({ x, y }: PagePoint, from: PagePoint, to: PagePoint): boolean {
  const within = (value: number, a: number, b: number) => value >= Math.min(a, b) && value <= Math.max(a, b);
  return within(x, from.x, to.x) && within(y, from.y, to.y);
}

/** The things whose middles are in the rectangle between two page points. */
export const thingsBetween = (stage: HTMLElement, from: PagePoint, to: PagePoint, size: EditorSize): string[] =>
  boxes(stage, size)
    .filter((box) => isBetween(box, from, to))
    .map(({ id }) => id);
