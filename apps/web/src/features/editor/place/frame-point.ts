import { normalizeFramePoint } from '../canvas';
import type { PagePoint } from './placing';

/** A page point as 0..1 of the game's picture. */
export function framePoint(stage: HTMLElement | null | undefined, { x, y }: PagePoint) {
  return stage ? normalizeFramePoint(x, y, stage.getBoundingClientRect()) : { x: 0, y: 0 };
}
