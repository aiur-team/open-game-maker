import { OrthographicCamera } from 'three';

/** The picture of the 2D starter, in level pixels. */
export const PICTURE = { width: 640, height: 480 };

/* As the 2D starter's camera (packages/sdk/src/camera/phaser/presets.ts, `side`): the player walks freely in the middle
 * 30% of the picture, and past it the picture closes a tenth of the gap with each frame. */
const FREE = 0.3 * PICTURE.width;
const CATCH_UP = 0.1;

/**
 * Looks straight at the level, without perspective. The SDK's own `side` rig looks down at a slant of 4 degrees and
 * always shows 16 units from top to bottom, so it can't show a pixel as a whole number of pixels.
 */
export function createSideCamera(levelWidth: () => number) {
  const { width, height } = PICTURE;
  const camera = new OrthographicCamera(-width / 2, width / 2, height / 2, -height / 2, 0.1, 2000);
  let left: number | undefined;
  const inside = (x: number) => Math.max(0, Math.min(Math.max(0, levelWidth() - width), x));
  const look = () => {
    /* A whole number of level pixels: each of them then stays a whole number of screen pixels while it moves. */
    camera.position.set(Math.round(left ?? 0) + width / 2, -height / 2, 1000);
    camera.updateMatrixWorld();
  };
  look();
  return {
    camera,
    /** The level pixel at the left edge. The level is as high as the picture, so the top is always 0. */
    left: () => Math.round(left ?? 0),
    jumpTo(x: number) {
      left = inside(x - width / 2);
      look();
    },
    follow(x: number) {
      if (left === undefined) return this.jumpTo(x);
      const away = x - (left + width / 2);
      const past = Math.sign(away) * Math.max(0, Math.abs(away) - FREE / 2);
      left = inside(left + past * CATCH_UP);
      look();
    },
  };
}
