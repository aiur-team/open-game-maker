import type { CSSProperties } from 'react';
import { create } from 'zustand';

import { normalizeFramePoint, type NormalizedPoint } from './canvas';
import { useEditorShell, type EditorSize } from './shell';

/** In page pixels, as pointer events give it. */
export type PagePoint = { x: number; y: number };

type CanvasView = {
  /** Hand's pan of the game's picture in pixels, and its zoom. */
  x: number;
  y: number;
  zoom: number;
  /** Where each placed thing stands, as 0..1 of the picture. A thing out of view has no place. */
  places: ReadonlyMap<string, NormalizedPoint>;
  /** Things in the creator's hand, this many pixels from their places. */
  held?: { ids: readonly string[]; x: number; y: number };
};

/** What is on the canvas now. The panel, the tool nav and the canvas are separate places of the one open editor. */
export const useCanvasView = create<CanvasView>()(() => ({ x: 0, y: 0, zoom: 1, places: new Map() }));

/** The boards' box around a thing (V2PlaceDrop, V2CellarArenaDesktop), which stands on the middle of its ring. */
const BOX_PX: Record<EditorSize, number> = { portrait: 90, landscape: 90, desktop: 150 };
const RING = 0.83;

/** A page point as 0..1 of the game's picture, wherever Hand has moved it. Nothing beside the picture. */
export function framePoint(stage: HTMLElement | null | undefined, { x, y }: PagePoint): NormalizedPoint | undefined {
  const picture = stage && (stage.querySelector('.game-frame') ?? stage).getBoundingClientRect();
  if (!picture || x < picture.left || x > picture.right || y < picture.top || y > picture.bottom) return undefined;
  return normalizeFramePoint(x, y, picture);
}

/** The style of the boards' `.ent` around a thing, inside a layer that fills the stage. Nothing while it is out of view. */
export function useThingBox(id: string | undefined): CSSProperties | undefined {
  const { size } = useEditorShell();
  const { x, y, zoom, places, held } = useCanvasView();
  const place = id === undefined ? undefined : places.get(id);
  if (id === undefined || !place) return undefined;
  const px = BOX_PX[size] * zoom;
  const by = held?.ids.includes(id) ? held : { x: 0, y: 0 };
  return {
    left: `calc(${place.x * zoom * 100}% + ${x + by.x - px / 2}px)`,
    top: `calc(${place.y * zoom * 100}% + ${y + by.y - px * RING}px)`,
    width: px,
    height: px,
  };
}

/** The boxes of the things in view, by their middles on the page. */
function boxes(stage: HTMLElement, size: EditorSize) {
  const { x, y, zoom, places } = useCanvasView.getState();
  const page = stage.getBoundingClientRect();
  const px = BOX_PX[size] * zoom;
  return Array.from(places, ([id, place]) => ({
    id,
    reach: px / 2,
    x: page.left + x + place.x * page.width * zoom,
    y: page.top + y + place.y * page.height * zoom + (0.5 - RING) * px,
  }));
}

/** The thing whose box holds a page point; of several, the one whose middle is nearest. */
export function thingAt(stage: HTMLElement, point: PagePoint, size: EditorSize): string | undefined {
  let nearest: { id: string; far: number } | undefined;
  for (const box of boxes(stage, size)) {
    const across = Math.abs(box.x - point.x);
    const down = Math.abs(box.y - point.y);
    const far = Math.hypot(across, down);
    if (across <= box.reach && down <= box.reach && far < (nearest?.far ?? Infinity)) nearest = { id: box.id, far };
  }
  return nearest?.id;
}

/** The things whose middles are in the rectangle between two page points. */
export function thingsBetween(stage: HTMLElement, from: PagePoint, to: PagePoint, size: EditorSize): string[] {
  const within = (value: number, a: number, b: number) => value >= Math.min(a, b) && value <= Math.max(a, b);
  return boxes(stage, size)
    .filter(({ x, y }) => within(x, from.x, to.x) && within(y, from.y, to.y))
    .map(({ id }) => id);
}
