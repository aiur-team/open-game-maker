import type { ControllerLayout, ControlKey, ControlPlace } from '@ogm/contracts/browser';

/** A control on the stage: `stick:<action>` for a stick or D-pad, `button:<action>` for a button. */
export type ControlId = ControlKey;
export type Shape = 'portrait' | 'landscape';

export const shapeOf = (frame: { width: number; height: number }): Shape =>
  frame.width > frame.height ? 'landscape' : 'portrait';

export function controlId(element: HTMLElement): ControlId | undefined {
  if (element.dataset.stick) return `stick:${element.dataset.stick}`;
  if (element.dataset.action) return `button:${element.dataset.action}`;
  return undefined;
}

/** The host overlay's controls, keyed by id, as it drew them in `layer`. */
export function controlElements(layer: HTMLElement): Map<ControlId, HTMLElement> {
  const found = new Map<ControlId, HTMLElement>();
  for (const element of layer.querySelectorAll<HTMLElement>('[data-stick], [data-action]')) {
    const id = controlId(element);
    if (id && !found.has(id)) found.set(id, element);
  }
  return found;
}

/** The control under a point in client coordinates, topmost (last drawn) first. */
export function controlAt(controls: Map<ControlId, HTMLElement>, x: number, y: number): ControlId | undefined {
  let hit: ControlId | undefined;
  for (const [id, element] of controls) {
    const box = element.getBoundingClientRect();
    if (x >= box.left && x <= box.right && y >= box.top && y <= box.bottom) hit = id;
  }
  return hit;
}

const clamp = (value: number) => Math.min(1, Math.max(0, value));

/** Where a control's centre sits now, as fractions of the layer, which is how a layout places it. */
export function centreOf(layer: HTMLElement, element: HTMLElement): { x: number; y: number } {
  const frame = layer.getBoundingClientRect();
  const box = element.getBoundingClientRect();
  return {
    x: clamp((box.left + box.width / 2 - frame.left) / frame.width),
    y: clamp((box.top + box.height / 2 - frame.top) / frame.height),
  };
}

/** The point moved by a client-pixel step, kept on the screen. */
export function moveBy(from: { x: number; y: number }, dx: number, dy: number, layer: DOMRect) {
  return { x: clamp(from.x + dx / layer.width), y: clamp(from.y + dy / layer.height) };
}

/** The layout with one control placed in one orientation; the other orientation keeps its own places. */
export function placeIn(
  layout: ControllerLayout | undefined,
  shape: Shape,
  id: ControlId,
  place: ControlPlace,
): ControllerLayout {
  return { ...layout, version: 1, [shape]: { ...layout?.[shape], [id]: place } };
}
