/** The mouse in `gm qa inputs`: the hand on the app's on-screen controls, and in the picture of a game that takes it. */
import type { CDPSession, Page } from 'playwright';

type Point = { x: number; y: number };
type Touch = Pick<CDPSession, 'send'>;
type Sent = { type: string; touchPoints: Point[] };

/** A mouse that presses, drags and lets go where a finger would. */
export function mouseTouch(page: Page): Touch {
  return {
    send: (async (_method: string, { type, touchPoints: [point] }: Sent) => {
      if (point) await page.mouse.move(point.x, point.y);
      if (type === 'touchStart') await page.mouse.down();
      if (type === 'touchEnd') await page.mouse.up();
    }) as Touch['send'],
  };
}

/** The same mouse without a press: only goes where the press will be. */
export function mouseAim(page: Page): Touch {
  return {
    send: (async (_method: string, { type, touchPoints: [point] }: Sent) => {
      if (type === 'touchStart' && point) await page.mouse.move(point.x, point.y);
    }) as Touch['send'],
  };
}

/** Where the mouse is held in a game's own picture: around the hero first, then at its corners. */
export const PICTURE_PLACES: readonly { name: string; x: number; y: number }[] = [
  { name: 'right', x: 0.75, y: 0.5 },
  { name: 'left', x: 0.25, y: 0.5 },
  { name: 'top', x: 0.5, y: 0.3 },
  { name: 'bottom', x: 0.5, y: 0.7 },
  { name: 'middle', x: 0.5, y: 0.5 },
  { name: 'top left', x: 0.25, y: 0.3 },
  { name: 'top right', x: 0.75, y: 0.3 },
  { name: 'bottom left', x: 0.25, y: 0.7 },
  { name: 'bottom right', x: 0.75, y: 0.7 },
];
