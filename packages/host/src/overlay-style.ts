import type { TouchIcon } from '@ogm/contracts/input';
import { TOUCH_ICON_SVG } from '@ogm/contracts/touch-icons';

export const STICK_SIZE = 100;
export const STICK_TRAVEL = STICK_SIZE / 2;
export const STICK_NUB_SIZE = 44;
export const MID_SIZE = 56;
/* The nub can travel past the ring. Leave room for it and a gap above a touch at the top of the zone. */
export const MID_STICK_CLEARANCE = STICK_TRAVEL + STICK_NUB_SIZE / 2 + 12;
/* The shell puts its 50px Back and Menu orbs 12px below the safe top. Keep a 12px gap below those. */
const MID_TOP_CLEARANCE = 74;
/* A page with a bar over the game (`--game-cover-top`) has one more row under it: the game's hearts and counters,
   and the editor's Pause and Play settings, which reach 52px down. Keep a small gap below that. */
const MID_COVER_CLEARANCE = 56;

/**
 * Lays the controls over the whole frame. A shell with a bar over the frame's bottom sets `--ogm-controls-bottom` to the
 * bar's reach above the safe area, and play's controls end above the bar. A menu's own buttons may stand right above the
 * bar (Blobs' Ready, #4261), so a menu's controls stay where play has them. A game that is told of the bar
 * (`--game-cover-bottom`) lifts its buttons over it, and a menu's controls with them.
 */
export function placeLayer(layer: HTMLElement, layout: string): void {
  Object.assign(layer.style, {
    position: 'absolute',
    inset: `0 0 var(${layout === 'menu' ? '--game-cover-bottom' : '--ogm-controls-bottom'}, 0px)`,
    pointerEvents: 'none',
  });
}

/** Under a shell's bar only the controls themselves take touches: the game around them stays the creator's to press. */
export const underBar = (layer: HTMLElement): boolean =>
  (layer.ownerDocument.defaultView?.getComputedStyle(layer).getPropertyValue('--ogm-controls-bottom').trim() ?? '') !==
  '';

export function observeClusterClear(
  primary: HTMLElement,
  mid: HTMLElement,
  row: HTMLElement[],
  layer: HTMLElement,
  side: 'left' | 'right',
  pitch: number,
): ResizeObserver | undefined {
  const inward = `${side === 'right' ? -pitch : pitch}px`;
  const adjust = () => {
    const outer = primary.getBoundingClientRect();
    const edge = mid.getBoundingClientRect();
    /* Move the whole row to preserve its spacing. */
    const shift = outer.top < edge.bottom && edge.top < outer.bottom ? inward : '';
    row.forEach((button) => (button.style.translate = shift));
  };
  adjust();
  if (typeof ResizeObserver === 'undefined') return;
  const observer = new ResizeObserver(adjust);
  observer.observe(layer);
  return observer;
}

export function styleHostButton(button: HTMLButtonElement, label: string, surface: string, rim: string): void {
  button.type = 'button';
  button.setAttribute('aria-label', label);
  Object.assign(button.style, {
    display: 'grid',
    placeItems: 'center',
    padding: '0',
    color: 'white',
    borderRadius: '50%',
    background: surface,
    border: `1px solid ${rim}`,
    pointerEvents: 'auto',
    touchAction: 'none',
  });
}

/** The corner a floating stick answers in. */
export function createStickZone(
  document: Document,
  action: string,
  side: 'left' | 'right',
  zone: { width: number; height: number },
): HTMLElement {
  const area = document.createElement('div');
  area.dataset.ogmStickZone = action;
  Object.assign(area.style, {
    position: 'absolute',
    left: side === 'left' ? '0' : 'auto',
    right: side === 'right' ? '0' : 'auto',
    bottom: '0',
    width: `${zone.width * 100}%`,
    height: `${zone.height * 100}%`,
    pointerEvents: 'auto',
    touchAction: 'none',
  });
  return area;
}

/** The count drawn on a button's corner (potions left); the caller sets its text. */
export function createBadge(document: Document, rim: string, ink: string): HTMLElement {
  const badge = document.createElement('span');
  badge.setAttribute('aria-hidden', 'true');
  badge.dataset.badge = '';
  Object.assign(badge.style, {
    position: 'absolute',
    top: '-4px',
    right: '-4px',
    boxSizing: 'border-box',
    minWidth: '20px',
    height: '20px',
    padding: '0 5px',
    borderRadius: '10px',
    background: rim,
    color: ink,
    font: '600 12px/20px system-ui, sans-serif',
    textAlign: 'center',
    pointerEvents: 'none',
  });
  return badge;
}

export function applyLayout(controls: HTMLElement[], layout: string): void {
  for (const control of controls) control.style.visibility = layout === 'menu' ? 'hidden' : '';
}

export const LANDSCAPE_CSS = `
[data-ogm-mid-controls] {
  --ogm-mid-ceiling: calc(100% - ${MID_SIZE + MID_TOP_CLEARANCE}px - env(safe-area-inset-top, 0px));
}
[data-ogm-mid-controls] > [data-ogm-stick-zone] {
  max-height: calc(var(--ogm-mid-ceiling) - ${MID_STICK_CLEARANCE}px);
}
[data-ogm-mid] {
  bottom: min(max(calc(50% - ${MID_SIZE / 2}px), calc(var(--ogm-mid-floor) + ${MID_STICK_CLEARANCE}px)), calc(var(--ogm-mid-ceiling) - max(0px, var(--game-cover-top, 0px) - ${MID_TOP_CLEARANCE - MID_COVER_CLEARANCE}px)));
}
[data-ogm-mid="left"] { transform: translateX(env(safe-area-inset-left, 0px)); }
[data-ogm-mid="right"] { transform: translateX(calc(-1 * env(safe-area-inset-right, 0px))); }
[data-ogm-safe-side="left"] { transform: translate(env(safe-area-inset-left, 0px), calc(-1 * env(safe-area-inset-bottom, 0px))); }
[data-ogm-safe-side="right"] { transform: translate(calc(-1 * env(safe-area-inset-right, 0px)), calc(-1 * env(safe-area-inset-bottom, 0px))); }
@media (orientation: landscape) {
  [data-ogm-dpad][data-side="left"] { left: 8px !important; bottom: 8px !important; }
  [data-ogm-dpad][data-side="right"] { right: 8px !important; bottom: 8px !important; }
  [data-ogm-compact-button][data-side="left"] { left: var(--ogm-landscape-offset) !important; bottom: var(--ogm-landscape-bottom) !important; }
  [data-ogm-compact-button][data-side="right"] { right: var(--ogm-landscape-offset) !important; bottom: var(--ogm-landscape-bottom) !important; }
}`;

export const DISABLED_OPACITY = '0.4';
export const EDGE = 24;
export const BUTTON_PITCH = 76;
/* At most two buttons a side: larger ones, in the room that two of the usual size take from the edge (164px). */
const PAIR_SIZE = 'min(76px, calc(25vw - 8px))';
/* Five buttons over both sides: the middle of the screen closes to 8px before they shrink, so they stay in one row. */
const ROW_OF_FIVE_SIZE = 'min(76px, calc((100vw - 38px) / 5))';
const PAIR_EDGE = 6;

/** The size of tap buttons lined up at both sides, or none for the usual one. */
export function rowSize(left: number, right: number): string | undefined {
  if (left <= 2 && right <= 2) return PAIR_SIZE;
  return left > 0 && right > 0 && left + right === 5 ? ROW_OF_FIVE_SIZE : undefined;
}

/** The edge row a button of a sided tap set lines up in; one with a slot or position takes that place instead (#4927). */
export const rowSide = (button: { side?: 'left' | 'right'; slot?: unknown; position?: unknown }) =>
  button.side ?? (button.slot || button.position ? undefined : 'right');

/** Line a tap button up at its side, `index` places from the left in a row of `count`; `size` when it is not the usual. */
export function placeInRow(
  button: HTMLElement,
  side: 'left' | 'right',
  index: number,
  count: number,
  size?: string,
): void {
  const place = side === 'left' ? index : count - 1 - index;
  const along = size
    ? `calc(${PAIR_EDGE}px + ${place} * (var(--ogm-pair) + ${PAIR_EDGE}px))`
    : `${EDGE + place * BUTTON_PITCH}px`;
  Object.assign(button.style, { left: 'auto', right: 'auto', [side]: along });
  button.dataset.side = side;
  button.dataset.ogmSafeSide = side;
  if (!size) return;
  button.style.setProperty('--ogm-pair', size);
  Object.assign(button.style, { bottom: `${PAIR_EDGE}px`, width: 'var(--ogm-pair)', height: 'var(--ogm-pair)' });
  Object.assign((button.firstElementChild as HTMLElement).style, { width: '50%', height: '50%' });
}
export const DOUBLE_DROP_MS = 350;
/* A floating stick is barely there at rest and takes its full look under the thumb (#1542). */
export const STICK_REST_OPACITY = '0.2';
/* A short touch is a tap; a longer touch holds the tap action until it lifts. */
export const TAP_MS = 250;
export const TAP_TRAVEL = 12;
/* A tap holds its button this long, so a game that samples once per tick still sees the press. */
export const TAP_PULSE_MS = 100;
/* After a release the floating aim stick stays put this long, and a thumb landing this close reuses it (#1531 r3). */
export const ANCHOR_HOLD_MS = 1500;
export const ANCHOR_REACH = 70;
export const STICK_HELD_OPACITY = '0.6';
/* What `@gm/sdk/menu` reads: the first stick moves focus, the first button confirms and the third goes back. */
export const MENU_BUTTONS = [0, 2];

export function addStickIcon(document: Document, nub: HTMLElement, name: TouchIcon, ink: string): void {
  const icon = document.createElement('span');
  icon.setAttribute('aria-hidden', 'true');
  icon.dataset.icon = name;
  icon.innerHTML = TOUCH_ICON_SVG[name];
  Object.assign(icon.style, { display: 'block', width: '24px', height: '24px', margin: '10px', color: ink });
  nub.append(icon);
}
