import type { TouchIcon } from '@ogm/contracts/input';
import { TOUCH_ICON_SVG } from '@ogm/contracts/touch-icons';

/* The overlay's one look: a dark glass disc, a light rim, and dark ink on the light nub or a count badge. */
export const SURFACE = 'rgba(0, 0, 0, 0.35)';
export const RIM = 'rgba(255, 255, 255, 0.6)';
export const INK = 'rgba(0, 0, 0, 0.7)';
export const STICK_SIZE = 100;
export const STICK_TRAVEL = STICK_SIZE / 2;
export const STICK_NUB_SIZE = 44;
export const MID_SIZE = 56;
/* The nub can travel past the ring. Leave room for it and a gap above a touch at the top of the zone. */
export const MID_STICK_CLEARANCE = STICK_TRAVEL + STICK_NUB_SIZE / 2 + 12;
/* The shell puts its 50px Back and Menu orbs 12px below the safe top. Keep a 12px gap below those. */
const MID_TOP_CLEARANCE = 74;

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

export function createHostButton(document: Document, label: string): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.setAttribute('aria-label', label);
  Object.assign(button.style, {
    display: 'grid',
    placeItems: 'center',
    padding: '0',
    color: 'white',
    borderRadius: '50%',
    background: SURFACE,
    border: `1px solid ${RIM}`,
    pointerEvents: 'auto',
    touchAction: 'none',
  });
  return button;
}

/** One style element per page, however many frames it plays. */
export function installLandscapeStyle(document: Document): void {
  if (document.getElementById('ogm-touch-landscape-style')) return;
  const element = document.createElement('style');
  element.id = 'ogm-touch-landscape-style';
  element.textContent = LANDSCAPE_CSS;
  document.head.append(element);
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

const LANDSCAPE_CSS = `
[data-ogm-mid-controls] {
  --ogm-mid-ceiling: calc(100% - ${MID_SIZE + MID_TOP_CLEARANCE}px - env(safe-area-inset-top, 0px));
}
[data-ogm-mid-controls] > [data-ogm-stick-zone] {
  max-height: calc(var(--ogm-mid-ceiling) - ${MID_STICK_CLEARANCE}px);
}
[data-ogm-mid] {
  bottom: min(max(calc(50% - ${MID_SIZE / 2}px), calc(var(--ogm-mid-floor) + ${MID_STICK_CLEARANCE}px)), var(--ogm-mid-ceiling));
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
