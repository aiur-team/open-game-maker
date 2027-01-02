import type { ControllerLayout, ControlKey, ControlPlace, ScreenArea } from '@ogm/contracts/controller';
import { layerControllerLayouts, makerLayoutOf } from '@ogm/contracts/controller-default';
import type { GameManifest } from '@ogm/contracts/game';
import { withoutHostValues } from '@ogm/contracts/host-controls';
import { controlsFor } from '@ogm/contracts/input';
import { TOUCH_ICON_SVG } from '@ogm/contracts/touch-icons';

import { addStickIcon } from './overlay-style.js';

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
  if (!valid) return inputs;
  /* Which touches the game reads, and which actions only a controller has, are its own, never part of a layout. */
  const { touchEvents, padButtons } = inputs.controls?.gameplay ?? {};
  const gameplay = { ...set, ...(touchEvents && { touchEvents }), ...(padButtons && { padButtons }) };
  return { ...inputs, controls: { ...inputs.controls, gameplay } };
}

/** The host's one rule for a phone held sideways: the layer of the controls is wider than tall. */
const isLandscape = (layer: HTMLElement) => layer.clientWidth > layer.clientHeight;

/**
 * Pin every placed control at its centre (fractions of the layer) and size, over the host's own placement and its
 * landscape rules; the layer's current shape picks the portrait or landscape places. Unplaced controls keep theirs.
 */
export function placeControls(layer: HTMLElement, layout: ControllerLayout | undefined, ink: string): void {
  const places = (isLandscape(layer) ? layout?.landscape : layout?.portrait) ?? {};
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
    if (place.icon) drawIcon(element as HTMLElement, place.icon, ink);
    if (place.zone && key.startsWith('stick:')) pinZone(layer, key.slice('stick:'.length), place.zone);
  }
}

/** A button's drawing, or the icon on a stick's nub, replaced by the place's; `none` leaves it blank. */
function drawIcon(element: HTMLElement, icon: NonNullable<ControlPlace['icon']>, ink: string): void {
  if (element.dataset.dpad !== undefined) return;
  if (element.dataset.stick !== undefined) {
    const nub = element.firstElementChild;
    if (!(nub instanceof HTMLElement) || nub.querySelector(`[data-icon="${icon}"]`)) return;
    nub.querySelector('[data-icon]')?.remove();
    if (icon !== 'none') addStickIcon(element.ownerDocument, nub, icon, ink);
    return;
  }
  const holder = element.querySelector<HTMLElement>('[data-icon]');
  if (!holder || holder.dataset.icon === icon) return;
  holder.dataset.icon = icon;
  holder.innerHTML = icon === 'none' ? '' : TOUCH_ICON_SVG[icon];
}

/** A floating stick's area moved to the place's, anywhere on screen instead of the stick's lower corner. */
function pinZone(layer: HTMLElement, action: string, zone: ScreenArea): void {
  const area = [...layer.children].find(
    (child): child is HTMLElement => child instanceof HTMLElement && child.dataset.ogmStickZone === action,
  );
  if (!area) return;
  const pinned = {
    left: `${zone.x * 100}%`,
    top: `${zone.y * 100}%`,
    width: `${zone.width * 100}%`,
    height: `${zone.height * 100}%`,
    right: 'auto',
    bottom: 'auto',
  };
  for (const [property, value] of Object.entries(pinned)) area.style.setProperty(property, value, 'important');
}

/**
 * Whether a new layout needs the controls drawn again: a changed set, or a control that loses its place (pinning
 * overwrote the host's own, so only a fresh draw restores it), and so does a changed icon or floating area. Moving or
 * resizing placed controls only re-pins them.
 */
export function needsRedraw(previous: ControllerLayout | undefined, next: ControllerLayout | undefined): boolean {
  if (JSON.stringify(previous?.set) !== JSON.stringify(next?.set)) return true;
  /* An icon or a floating area that changes or goes away also needs the host's own drawn again first. */
  const drawn = (place: ControlPlace | undefined) => JSON.stringify([place?.icon, place?.zone]);
  return (['portrait', 'landscape'] as const).some((shape) =>
    Object.entries(previous?.[shape] ?? {}).some(([key, place]) => {
      const now = next?.[shape]?.[key as ControlKey];
      return !now || ((place.icon || place.zone) && drawn(place) !== drawn(now));
    }),
  );
}

/** The player's own layout, the one the maker of the game gives every player, and the side the player has the buttons on. */
type Layers = { own?: ControllerLayout | undefined; maker?: ControllerLayout | undefined; side: 'left' | 'right' };

/** The overlay's controller layout: which inputs it draws, and the places it pins after every draw. */
export class ControllerPlacement {
  private layout: ControllerLayout | undefined;
  private layers: Layers = { side: 'right' };
  /** The shape the controls were last drawn for; a hidden layer has none of its own. */
  private landscape: boolean | undefined;
  private readonly observer: ResizeObserver | undefined;
  /** What to draw for the game's own inputs, as `take` last made them. */
  current: Inputs;

  constructor(
    private readonly layer: HTMLElement,
    private game: Inputs,
    /** Its `setInputs` draws the game's inputs again, releasing held input first. */
    private readonly overlay: { readonly layout: string; setInputs(game: Inputs): void },
    /** The overlay's dark ink, for an icon drawn on a stick's light nub. */
    private readonly ink: string,
  ) {
    this.current = this.take(game);
    if (typeof ResizeObserver === 'undefined') return;
    this.observer = new ResizeObserver(() => this.resized());
    this.observer.observe(layer);
  }

  /** The game's gameplay set swapped for the layout's, and each set for the one that the screen's shape asks for. */
  take(game: Inputs): Inputs {
    this.game = game;
    if (this.layer.clientWidth) this.landscape = isLandscape(this.layer);
    const inputs = withLayoutSet(game, this.layout);
    const controls = inputs.controls && controlsFor(inputs.controls, this.landscape === true);
    return (this.current = controls ? { ...inputs, controls } : inputs);
  }

  /** Draws again after a turn, if that changes the set on screen or a layout places its controls by shape. */
  private resized(): void {
    const { landscape, current } = this;
    this.take(this.game);
    if (this.landscape === landscape) return;
    const set = ({ controls }: Inputs) => JSON.stringify(controls?.[this.overlay.layout]);
    if ((this.layout && landscape !== undefined) || set(current) !== set(this.current))
      this.overlay.setInputs(this.game);
  }

  /** Take a new layout or side: the overlay draws again when it must, else the places are pinned now. */
  set(change: Partial<Layers>): void {
    this.layers = { ...this.layers, ...change };
    const { own, maker, side } = this.layers;
    const layout = layerControllerLayouts(own, maker, side);
    const redraw = needsRedraw(this.layout, layout);
    this.layout = layout;
    if (redraw) this.overlay.setInputs(this.game);
    else this.place();
  }

  /** What the host sends the game: a design goes without the layout its maker saved in it, which applies here. */
  forGame<T>(type: string, payload: T): T {
    if (type !== 'design.apply') return payload;
    const design = payload as T & Parameters<typeof withoutHostValues>[0];
    this.set({ maker: makerLayoutOf(design.doc) });
    return withoutHostValues(design);
  }

  /** What the maker of the game gives every player, as made for the right hand. */
  get makerLayout(): ControllerLayout | undefined {
    return this.layers.maker;
  }

  place(): void {
    placeControls(this.layer, this.layout, this.ink);
  }

  dispose(): void {
    this.observer?.disconnect();
  }
}
