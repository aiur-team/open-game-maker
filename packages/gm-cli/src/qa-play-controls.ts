import type { FrameRect } from './qa-play-check.js';
import type { tapGameStep } from './qa-tap-path.js';

type Page = Parameters<typeof tapGameStep>[0];

/** A stick's nub travels this far past its box (packages/host/src/overlay.ts). */
const NUB_PX = 22;

/**
 * Where OGM draws its own controls, as parts of the game's frame. They are not the game's picture: the stick moves with
 * the input, and the buttons lie in the flat bars around a sideways game on an upright phone, which would then count as
 * drawn and make every move look smaller (#3727).
 */
export async function ownControls(
  page: Page,
  frame: { x: number; y: number; width: number; height: number },
): Promise<FrameRect[]> {
  const boxes = await page.locator('button:visible, [data-stick]:visible').evaluateAll(
    (controls, nub) =>
      controls.map((control) => {
        const { x, y, width, height } = control.getBoundingClientRect();
        const margin = control.hasAttribute('data-stick') ? nub : 0;
        return { x: x - margin, y: y - margin, width: width + 2 * margin, height: height + 2 * margin };
      }),
    NUB_PX,
  );
  return boxes.map((box) => ({
    left: (box.x - frame.x) / frame.width,
    top: (box.y - frame.y) / frame.height,
    width: box.width / frame.width,
    height: box.height / frame.height,
  }));
}
