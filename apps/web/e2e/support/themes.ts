import { expect, type Locator, type Page } from '@playwright/test';

/** A part whose board is dark in every theme keeps each of its colours when the app turns light. */
export async function expectSameInEveryTheme(page: Page, part: Locator) {
  const turn = (name: string) =>
    page.evaluate((theme) => void (document.documentElement.dataset.ogmTheme = theme), name);
  const colours = () =>
    part.evaluate((root) =>
      [root, ...root.querySelectorAll('*')]
        .flatMap((element) => [element, ...(element.shadowRoot?.querySelectorAll('*') ?? [])])
        .flatMap((element) =>
          ['', '::before', '::after'].flatMap((pseudo) => {
            const style = getComputedStyle(element, pseudo);
            if (pseudo && ['none', 'normal'].includes(style.content)) return [];
            const { color, backgroundColor, backgroundImage, borderTopColor, boxShadow, fill } = style;
            const name = `${element.tagName}.${element.getAttribute('class')}${pseudo}`;
            return [name, color, backgroundColor, backgroundImage, borderTopColor, boxShadow, fill].join(' | ');
          }),
        ),
    );
  for (const theme of ['light', 'prism'])
    /* What arrives between the two looks is there for both of the next try. */
    await expect(async () => {
      await turn('dark');
      const dark = await colours();
      await turn(theme);
      expect(await colours(), theme).toEqual(dark);
    }).toPass({ timeout: 10_000 });
  await turn('dark');
}
