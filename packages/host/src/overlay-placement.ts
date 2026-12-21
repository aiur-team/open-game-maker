import type { ControllerLayout, ControlKey } from '@ogm/contracts/controller';
import type { GameManifest } from '@ogm/contracts/game';

type Inputs = GameManifest['inputs'];
const PINNED = ['left', 'top', 'right', 'bottom', 'transform', 'translate', 'scale'] as const;

/** The key a layout uses for one of the overlay's controls, or none for anything else in the layer. */
export function controlKey(element: HTMLElement): ControlKey | undefined {
  if (element.dataset.stick) return `stick:${element.dataset.stick}`;
  if (element.dataset.action) return `button:${element.dataset.action}`;
  return undefined;
}

/**
 * The game's inputs with the layout's gameplay set in place of its own. A set naming an action the game does not
 * declare with that kind (a layout saved before the game changed) is ignored, so the game's own controls show.
 */
export function withLayoutSet(inputs: Inputs, layout: ControllerLayout | undefined): Inputs {
  const set = layout?.set;
  if (!set) return inputs;
  const kinds = inputs.actions;
  const sticks = [set.stick, set.secondStick, ...set.buttons.flatMap((b) => (b.dragStick ? [b.dragStick] : []))];
  const buttons = [...set.buttons.map((b) => b.action), ...(set.secondStickTap ? [set.secondStickTap] : [])];
  const valid =
    sticks.every((action) => !action || kinds[action] === 'stick') &&
    buttons.every((action) => kinds[action] === 'button');
  return valid ? { ...inputs, controls: { ...inputs.controls, gameplay: set } } : inputs;
}

/**
 * Pin every placed control at its centre (fractions of the layer) and size, over the host's own placement and its
 * landscape rules; the layer's current shape picks the portrait or landscape places. Unplaced controls keep theirs.
 */
export function placeControls(layer: HTMLElement, layout: ControllerLayout | undefined): void {
  const places = (layer.clientWidth > layer.clientHeight ? layout?.landscape : layout?.portrait) ?? {};
  for (const element of layer.children) {
    const key = element instanceof HTMLElement ? controlKey(element) : undefined;
    const place = key && places[key];
    if (!place) continue;
    const pinned: Record<(typeof PINNED)[number], string> = {
      left: `${place.x * 100}%`,
      top: `${place.y * 100}%`,
      right: 'auto',
      bottom: 'auto',
      transform: 'translate(-50%, -50%)',
      translate: 'none',
      scale: String(place.size ?? 1),
    };
    for (const property of PINNED) (element as HTMLElement).style.setProperty(property, pinned[property], 'important');
  }
}

/**
 * Whether a new layout needs the controls drawn again: a changed set, or a control that loses its place (pinning
 * overwrote the host's own, so only a fresh draw restores it). Moving or resizing placed controls only re-pins them.
 */
export function needsRedraw(previous: ControllerLayout | undefined, next: ControllerLayout | undefined): boolean {
  if (JSON.stringify(previous?.set) !== JSON.stringify(next?.set)) return true;
  return (['portrait', 'landscape'] as const).some((shape) =>
    Object.keys(previous?.[shape] ?? {}).some((key) => !next?.[shape]?.[key as ControlKey]),
  );
}

/** Calls back when the layer turns between portrait and landscape, so the other shape's places apply. */
export function watchShape(layer: HTMLElement, onTurn: () => void): () => void {
  if (typeof ResizeObserver === 'undefined') return () => undefined;
  let landscape: boolean | undefined;
  const observer = new ResizeObserver(() => {
    if (!layer.clientWidth) return;
    const now = layer.clientWidth > layer.clientHeight;
    if (landscape !== undefined && now !== landscape) onTurn();
    landscape = now;
  });
  observer.observe(layer);
  return () => observer.disconnect();
}

/** The overlay's controller layout: which inputs it draws, and the places it pins after every draw. */
export class ControllerPlacement {
  private layout: ControllerLayout | undefined;
  private stopShape: () => void;

  constructor(
    private readonly layer: HTMLElement,
    private game: Inputs,
    /** Draws `game` again, releasing held input first; the overlay passes its own `setInputs`. */
    redraw: (game: Inputs) => void,
  ) {
    this.stopShape = watchShape(layer, () => this.layout && redraw(this.game));
  }

  /** The inputs to draw for the game's own: its gameplay set swapped for the layout's. */
  inputs(game: Inputs): Inputs {
    this.game = game;
    return withLayoutSet(game, this.layout);
  }

  /** Take a new layout; true when the overlay must draw again from `inputs(game)`, else it is re-pinned now. */
  set(layout: ControllerLayout | undefined): boolean {
    const redraw = needsRedraw(this.layout, layout);
    this.layout = layout;
    if (!redraw) this.place();
    return redraw;
  }

  get gameInputs(): Inputs {
    return this.game;
  }

  place(): void {
    placeControls(this.layer, this.layout);
  }

  dispose(): void {
    this.stopShape();
  }
}
