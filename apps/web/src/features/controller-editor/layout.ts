/** A control on the stage: `stick:<action>` for a stick or D-pad, `button:<action>` for a button. */
export type ControlId = `stick:${string}` | `button:${string}`;
export type Offset = { x: number; y: number };
/** How the editor changes a control's look: its size in percent and its move from the host's place, in CSS px. */
export type Adjust = { size: number; offset: Offset };
export const DEFAULT_ADJUST: Adjust = { size: 100, offset: { x: 0, y: 0 } };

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

/** Apply the editor's size and move on top of the host's own placement. */
export function applyAdjust(element: HTMLElement, adjust: Adjust): void {
  element.style.scale = adjust.size === 100 ? '' : String(adjust.size / 100);
  element.style.translate =
    adjust.offset.x || adjust.offset.y ? `${Math.round(adjust.offset.x)}px ${Math.round(adjust.offset.y)}px` : '';
}
