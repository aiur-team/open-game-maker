import { expect, type Locator, type Page } from '@playwright/test';

/** A part whose board is dark in every theme keeps each of its colours when the app turns light. */
export async function expectSameInEveryTheme(page: Page, part: Locator) {
  const colours = () =>
    part.evaluate((root) =>
      [root, ...root.querySelectorAll('*')].map((element) => {
        const { color, backgroundColor, backgroundImage, borderTopColor, fill } = getComputedStyle(element);
        return [element.className.toString(), color, backgroundColor, backgroundImage, borderTopColor, fill].join(
          ' | ',
        );
      }),
    );
  const dark = await colours();
  for (const theme of ['light', 'prism']) {
    await page.evaluate((name) => void (document.documentElement.dataset.ogmTheme = name), theme);
    await expect.poll(colours, theme).toEqual(dark);
  }
  await page.evaluate(() => void (document.documentElement.dataset.ogmTheme = 'dark'));
}
