import { expect, type Locator, type Page } from '@playwright/test';

/** The phone every editor screen has to work on, held upright. */
export const PHONE = { width: 390, height: 844 };

/** A finger hits each of these: 44 by 44 px around its middle are its own, with nothing over them, on the page. */
export async function expectForFinger(...buttons: Locator[]): Promise<void> {
  for (const button of buttons) {
    await expect(button).toBeVisible();
    await expect.poll(() => button.evaluate(missed), `${button} for a finger`).toEqual([]);
  }
}

/** Runs in the page: the points of the 44 px around the middle that something else takes. */
function missed(button: Element) {
  const { x, y, width, height } = button.getBoundingClientRect();
  return [
    [0, 0],
    [-21, 0],
    [21, 0],
    [0, -21],
    [0, 21],
  ].filter(([dx, dy]) => !button.contains(document.elementFromPoint(x + width / 2 + dx!, y + height / 2 + dy!)));
}

/** The game's own stick and buttons are there, a finger reaches each, and no button of the editor lies over one. */
export async function expectPlayControlsFree(page: Page): Promise<void> {
  const controls = page.locator('.game-frame :is([data-stick], [data-action])');
  await expect(controls.first()).toBeVisible();
  await expect
    .poll(() =>
      controls.evaluateAll((all) => {
        const editor = [...document.querySelectorAll('.ogm-board.ev button')].map((one) => one.getBoundingClientRect());
        return all.flatMap((control) => {
          const box = control.getBoundingClientRect();
          const on = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
          const over = editor.some(
            (other) =>
              other.x < box.right && box.x < other.right && other.y < box.bottom && box.y < other.bottom && other.width,
          );
          const { stick, action } = (control as HTMLElement).dataset;
          return control.contains(on) && !over ? [] : [stick ?? action];
        });
      }),
    )
    .toEqual([]);
}
