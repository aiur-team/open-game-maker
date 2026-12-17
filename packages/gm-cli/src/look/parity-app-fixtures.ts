type Browser = Awaited<ReturnType<typeof import('@ogm/gm-verify').launchWebkit>>;
type Page = Awaited<ReturnType<Browser['newPage']>>;
type Mock = unknown | ((body: unknown) => unknown);
type AppFixture = {
  head: string;
  /** POST and GET API mocks by path; a function answers from the request's JSON body. */
  post: Record<string, Mock>;
  get?: Record<string, unknown>;
  arrive(page: Page): Promise<void>;
};

const font = (id: string, family: string) => ({
  id,
  title: family,
  kind: 'font',
  pack: { id: 'parity', title: 'Parity fonts' },
  license: 'OFL',
  aiGenerated: false,
  rights: { uses: ['in-game'], attribution: null },
  font: { family, weight: 400, italic: false, categories: [] },
  previews: { source: `/fonts/${id}.ttf` },
});

/** NgLogo's sample state: the creator's message with liked and disliked font chips, then two word marks. */
const LOGO_MESSAGE = 'Chunky storybook letters, warm orange and gold';
/**
 * The board draws its word marks as live text at each slot's size, so each slot gets its own image, rendered from the
 * board's `.lgo-t a` / `.lgo-t d` at that slot's content box (whole pixels, 1x) and shown unscaled.
 * ponytail: rendered for the 390 and 1440 boards only; other widths scale the nearer set.
 */
const WORD_MARKS = '/apps/web/design-parity/new-game-logo';
async function showBoardWordMarks(page: Page) {
  const width = (page.viewportSize()?.width ?? 390) >= 1024 ? 1440 : 390;
  await page.evaluate(
    ({ dir, width }) => {
      const preview = document.querySelectorAll<HTMLImageElement>("[data-part='logo-preview'] img");
      const options = document.querySelectorAll<HTMLImageElement>('.ogm-logo-option img');
      const slots = [
        ...Array.from(preview, (img) => [img, 'a-preview'] as const),
        ...Array.from(options, (img, index) => [img, `${'ad'[index]}-option`] as const),
      ];
      return Promise.all(
        slots.map(([img, name]) => {
          img.src = `${dir}/cozy-adventure-${name}-${width}.png`;
          return img.decode();
        }),
      );
    },
    { dir: WORD_MARKS, width },
  );
}
const logoBoard: AppFixture = {
  head: '.new-logo-head',
  post: {
    // The opening request stays pending (its progress line hides once the creator writes); the message gets the logos.
    '/api/v1/new-game/logos': (body: unknown) =>
      (body as { messages?: string[] } | null)?.messages?.length
        ? {
            id: 'ready',
            status: 'ready',
            options: ['a', 'd'].map((style, index) => ({
              index,
              url: `${WORD_MARKS}/cozy-adventure-${style}-option-390.png`,
              meta: { aiGenerated: true, source: 'parity fixture' },
            })),
          }
        : { id: 'first', status: 'pending', options: [] },
  },
  get: {
    '/api/v1/new-game/logos/first': { id: 'first', status: 'pending', options: [] },
    '/api/catalog/assets': {
      assets: [font('lilita', 'Lilita One'), font('cinzel', 'Cinzel Decorative'), font('luckiest', 'Luckiest Guy')],
      nextCursor: null,
    },
  },
  async arrive(page) {
    await page.getByRole('button', { name: 'Fonts from the catalogue' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('combobox', { name: 'Like', exact: true }).selectOption({ label: 'Lilita One' });
    await dialog.getByRole('combobox', { name: 'Dislike', exact: true }).selectOption({ label: 'Cinzel Decorative' });
    await dialog.getByRole('button', { name: 'Add to chat' }).click();
    await page.getByRole('textbox', { name: 'Describe your logo' }).fill(LOGO_MESSAGE);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await page
      .locator('button[aria-label="Logo option 1"][aria-pressed="true"]')
      .waitFor({ state: 'visible', timeout: 10_000 });
    await showBoardWordMarks(page);
    await page.mouse.move(0, 0);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  },
};

/** Per fixture: the element that shows the route has rendered, API mocks, and the steps to the artboard's state. */
export const APP_FIXTURES: Record<string, AppFixture> = {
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
  'new-game-logo': logoBoard,
  /* NgLogo with a draft in the composer (board state "typed"). */
  'new-game-logo-typed': {
    ...logoBoard,
    async arrive(page) {
      await logoBoard.arrive(page);
      await page.getByRole('textbox', { name: 'Describe your logo' }).fill('Make it gold');
      await page.getByRole('textbox', { name: 'Describe your logo' }).blur();
    },
  },
  /* NgLogo with its fonts dialog open on the attached fonts. */
  'new-game-logo-fonts': {
    ...logoBoard,
    async arrive(page) {
      await logoBoard.arrive(page);
      await page.getByRole('button', { name: 'Fonts from the catalogue' }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Add to chat' }).waitFor();
      await page.mouse.move(0, 0);
    },
  },
};
