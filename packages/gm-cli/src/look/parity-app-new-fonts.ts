import { BoardPicture, type AppFixture } from './parity-app-logo.js';

type Page = Parameters<AppFixture['arrive']>[0];
const timeout = { timeout: 10_000 };

/** NgFonts.dc.html: the fonts to choose the game's text from. */
const source = (family: string) => `/api/catalog/media/${family.replaceAll(' ', '')}`;
const FONTS = [
  ['Alegreya', 'serif'],
  ['Spectral', 'serif'],
  ['IM Fell English', 'serif'],
  ['VT323', 'pixel'],
  ['Patrick Hand', 'handwritten'],
  ['Nunito', 'sans'],
].flatMap(([family, category]) =>
  [false, true].map((italic) => ({
    id: `${family}${italic ? '-italic' : ''}`,
    title: family,
    kind: 'font',
    license: 'OFL-1.1',
    aiGenerated: false,
    pack: { id: 'google-fonts', title: 'Google Fonts' },
    rights: { uses: ['in-game'], attribution: null },
    font: { family, categories: [category], weight: 400, italic },
    previews: { source: source(family!) },
  })),
);

/** The game's text font, as the boards show it chosen or after a search. */
export function newGameFonts(styles: { id: string }[]): Record<string, AppFixture> {
  const step = (arrive: (page: Page) => Promise<void>): AppFixture => ({
    head: '.ngf-head',
    post: {},
    get: {
      '/api/catalog/style-families': styles.map((style) => ({
        ...style,
        thumbnail: { url: '/_blob/51ed2380b47e97e9b77f2e77d8dae0c8', aiGenerated: false },
      })),
      '/api/catalog/assets': { assets: FONTS, nextCursor: null },
      ...Object.fromEntries(
        FONTS.map(({ title }) => [
          source(title),
          new BoardPicture(
            `/apps/web/design-parity/fonts/${title.replaceAll(' ', '')}.${title === 'Nunito' ? 'ttf' : 'woff2'}`,
          ),
        ]),
      ),
    },
    session: {
      'ogm.newGame.1': JSON.stringify({
        userId: 'u1',
        at: Date.now(),
        values: { choices: { family: { picks: ['isometric-2d'] } } },
      }),
    },
    async arrive(page) {
      await page.getByRole('button', { name: 'Alegreya', pressed: true }).waitFor(timeout);
      await arrive(page);
      await page.mouse.move(0, 0);
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    },
  });
  return {
    'new-game-fonts': step(async () => {}),
    'new-game-fonts-picked': step(async (page) => {
      /* A sample still on its way is dropped with its row. */
      await page.waitForLoadState('networkidle');
      await page.getByRole('textbox', { name: 'Search game text fonts' }).fill('serif');
      await page.getByRole('button', { name: 'Spectral' }).click(timeout);
    }),
  };
}
