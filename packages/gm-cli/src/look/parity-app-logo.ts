type Browser = Awaited<ReturnType<typeof import('@ogm/gm-verify').launchWebkit>>;
type Page = Awaited<ReturnType<Browser['newPage']>>;
type Mock = unknown | ((body: unknown) => unknown);
export type AppFixture = {
  head: string;
  /** POST and GET API mocks by path; a function answers from the request's JSON body. */
  post: Record<string, Mock>;
  get?: Record<string, unknown>;
  /** What this tab's session storage holds before the app starts. */
  session?: Record<string, string>;
  /** Chats by path: the messages their event stream sends once. */
  streams?: Record<string, unknown[]>;
  /** The page in the game's frame, for a screen that holds one. */
  frame?: string;
  /** How the board writes its dates, if not as in the United States. */
  locale?: string;
  arrive(page: Page): Promise<void>;
};

/** An API answer that is one of the boards' own pictures. */
export class BoardPicture {
  constructor(readonly path: string) {}
}

/** An answer whose headers the app reads too. */
export class Answer {
  constructor(
    readonly json: unknown,
    readonly headers: Record<string, string>,
  ) {}
}

/** NgLogo's sample state: the creator's message, then two word marks. */
const LOGO_MESSAGE = 'Chunky storybook letters, warm orange and gold';
/**
 * The board draws its word marks as live text at each slot's size, so each slot gets its own image, rendered from the
 * board's `.lgo-t a` / `.lgo-t d` at that slot's content box (whole pixels, 1x) and shown unscaled.
 * One set for each board: phone, landscape and desktop.
 */
const WORD_MARKS = '/apps/web/design-parity/new-game-logo';
async function showBoardWordMarks(page: Page) {
  const size = page.viewportSize()?.width ?? 390;
  const width = size >= 960 ? 1440 : size > 600 ? 844 : 390;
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
  },
  async arrive(page) {
    await page.getByRole('textbox', { name: 'Describe your logo' }).fill(LOGO_MESSAGE);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await page
      .locator('button[aria-label="Logo 1"][aria-pressed="true"]')
      .waitFor({ state: 'visible', timeout: 10_000 });
    await showBoardWordMarks(page);
    await page.mouse.move(0, 0);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  },
};

/** The Logo step's fixtures: the element that shows it has rendered, API mocks, and the steps to the board's state. */
export const LOGO_FIXTURES: Record<string, AppFixture> = {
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
};
