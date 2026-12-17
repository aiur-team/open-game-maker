type Browser = Awaited<ReturnType<typeof import('@ogm/gm-verify').launchWebkit>>;
type Page = Awaited<ReturnType<Browser['newPage']>>;

/** Per fixture: the element that shows the route has rendered, POST mocks, and the steps to the artboard's state. */
export const APP_FIXTURES: Record<
  string,
  { head: string; post: Record<string, unknown>; arrive(page: Page): Promise<void> }
> = {
  'new-game': {
    head: '.new-game-head',
    post: {},
    async arrive(page) {
      for (const name of ['Adventure', 'RPG']) {
        const button = page.getByRole('button', { name, exact: true });
        await button.waitFor({ state: 'visible', timeout: 10_000 });
        await button.evaluate((element) => (element as HTMLElement).click());
        await page.waitForFunction(
          (label) =>
            Array.from(document.querySelectorAll('button')).some(
              (element) => element.textContent?.trim() === label && element.getAttribute('aria-pressed') === 'true',
            ),
          name,
          { timeout: 10_000 },
        );
      }
    },
  },
  'new-game-logo': {
    head: '.new-logo-head',
    post: {
      '/api/v1/new-game/logos': {
        id: 'ready',
        status: 'ready',
        options: [0, 1].map((index) => ({
          index,
          url: '/brand/logo.webp',
          meta: { aiGenerated: true, source: 'parity fixture' },
        })),
      },
    },
    async arrive(page) {
      await page
        .locator('button[aria-label="Logo option 1"][aria-pressed="true"]')
        .waitFor({ state: 'visible', timeout: 10_000 });
    },
  },
};
