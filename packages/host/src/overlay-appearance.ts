import * as style from './overlay-style.js';

export { diamondPlaces, placeInDiamond } from './overlay-diamond.js';

export function observeRaisedRow(
  row: HTMLElement[],
  mid: HTMLElement | undefined,
  layer: HTMLElement,
  touchSide: 'left' | 'right',
): ResizeObserver | undefined {
  const primary = row[0];
  if (primary && mid) return style.observeClusterClear(primary, mid, row, layer, touchSide, style.BUTTON_PITCH);
}

/** Centred on the bottom edge whatever the hand, lifted over the home indicator. */
export function pinBottomCentre(button: HTMLElement): HTMLElement {
  delete button.dataset.side;
  delete button.dataset.ogmSafeSide;
  Object.assign(button.style, {
    left: '50%',
    right: 'auto',
    bottom: `${style.EDGE}px`,
    width: '64px',
    height: '64px',
    transform: 'translate(-50%, calc(-1 * env(safe-area-inset-bottom, 0px)))',
  });
  return button;
}
