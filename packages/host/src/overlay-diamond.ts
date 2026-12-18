import type { DiamondSlot } from '@ogm/contracts/input';
import { EDGE } from './overlay-style.js';

/* The standard face-button diamond: declared buttons fill these slots in this order. */
const ORDER: DiamondSlot[] = ['top', 'left', 'right', 'bottom'];
export const DIAMOND_SIZE = 52;
export const DIAMOND_PRIMARY_SIZE = 64;
/* From the diamond's centre to each slot's centre. */
export const DIAMOND_REACH = 54;
/* The centre leaves a bottom primary EDGE above the screen edge; the outer slot stays clear of a portrait stick zone. */
const CENTRE = EDGE + DIAMOND_REACH + DIAMOND_PRIMARY_SIZE / 2;

interface DiamondButton {
  position?: string;
  slot?: DiamondSlot;
  primary?: boolean;
}

export interface DiamondPlace {
  slot: DiamondSlot;
  primary: boolean;
}

/**
 * Diamond slots, in order, for the buttons that stay in the cluster, or undefined when they keep the cluster: a set
 * must ask for the diamond, a game with no control set gets it by default, and more than four buttons never fit it.
 */
export function diamondPlaces(
  declared: readonly (readonly [string, DiamondButton | undefined])[],
  set: { buttonLayout?: string } | undefined,
): DiamondPlace[] | undefined {
  const layout = set ? set.buttonLayout : 'diamond';
  /* Positioned buttons stand outside the cluster, so outside the diamond too. */
  const buttons = declared.map(([, button]) => button).filter((button) => !button?.position);
  if (layout !== 'diamond' || buttons.length > 4) return undefined;
  const taken = new Set(buttons.flatMap((button) => (button?.slot ? [button.slot] : [])));
  const free = ORDER.filter((slot) => !taken.has(slot));
  const claimed = new Set<DiamondSlot>();
  return buttons.map((button) => {
    /* Free slots outnumber the unslotted buttons, since a diamond holds at most four. */
    const slot = button?.slot && !claimed.has(button.slot) ? button.slot : free.shift()!;
    claimed.add(slot);
    return { slot, primary: !!button?.primary };
  });
}

/** Position a host button in its diamond slot, mirrored with the rest of the controls for left hands. */
export function placeInDiamond(button: HTMLElement, place: DiamondPlace, raise: number, side: 'left' | 'right'): void {
  const size = place.primary ? DIAMOND_PRIMARY_SIZE : DIAMOND_SIZE;
  const across = place.slot === 'left' ? -DIAMOND_REACH : place.slot === 'right' ? DIAMOND_REACH : 0;
  const up = place.slot === 'top' ? DIAMOND_REACH : place.slot === 'bottom' ? -DIAMOND_REACH : 0;
  /* Measured from the hand's edge, so a left hand mirrors the diamond like the cluster. */
  const fromEdge = `${CENTRE - across - size / 2}px`;
  button.dataset.ogmDiamond = place.slot;
  if (place.primary) button.dataset.ogmPrimary = '';
  Object.assign(button.style, {
    right: side === 'right' ? fromEdge : 'auto',
    left: side === 'left' ? fromEdge : 'auto',
    bottom: `${raise + CENTRE - EDGE + up - size / 2}px`,
    width: `${size}px`,
    height: `${size}px`,
  });
  const icon = button.querySelector<HTMLElement>('[data-icon]');
  if (icon) icon.style.width = icon.style.height = `${size / 2}px`;
}
