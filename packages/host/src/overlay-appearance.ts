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
