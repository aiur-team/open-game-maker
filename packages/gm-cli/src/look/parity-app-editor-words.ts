import { type AppFixture } from './parity-app-logo.js';
import { control, gameEditor, rest, timeout } from './parity-app-editor-game.js';
import { game } from './parity-app-editor-lists.js';

/** prototypes/ui/editor-words: what three people say, over a place of plain shapes. */
type Page = Parameters<AppFixture['arrive']>[0];
type Text = { id: string; text: string; speaker?: string; shown?: true; own?: string; voiced?: true };
type Changed = Record<string, string>;
const BREAD = 'Fresh bread, {name}!';
const ROLLS = 'Warm rolls, {name}!';
const LONG =
  'Frisches Brot, {name}! Heute mit Sonnenblumenkernen, und die alte Mühle mahlt wieder, seit das Wasser zurück ist.';
const texts = (first: string, more: object = {}): Text[] => [
  { id: 'kit.1', text: first, speaker: 'Kit', shown: true, ...more },
  { id: 'kit.2', text: 'Come back soon.', speaker: 'Kit' },
  { id: 'kit.3', text: 'The oven is still warm.', speaker: 'Kit' },
  { id: 'ari.1', text: 'The bridge is out. Take the long way round.', speaker: 'Ari' },
  { id: 'ari.2', text: 'Have you seen my lantern?', speaker: 'Ari' },
  { id: 'kim.1', text: 'Shh. The old mill is not empty.', speaker: 'Kim' },
];
/** The scene of the drawing with its people, from its scene.js. */
const picture = (width: number, height: number) => ({
  file: `/apps/web/design-parity/editor-courtyard/people-${width}x${height}.svg`,
  css: `left:0;top:0;width:${width}px;height:${height}px`,
});

const FULL = 'Warm rolls, {name}! Take two, the road to the mill is long and the night comes early.';
/** The line on screen, being written. */
const write = async (page: Page) => {
  await page.locator('.ev .one > button').first().click(timeout);
  await page.locator('.ev .one textarea').waitFor(timeout);
};

const open = (lines: Text[], changed: Changed, then: (page: Page) => Promise<void> = rest, maxLength = 200) => {
  const board = game(Object.keys(changed).length ? { 'words.lines': changed } : {});
  const { controls, editorCategories, ...manifest } = board.manifest as unknown as {
    controls: object[];
    editorCategories: { subcategories: object[] }[];
  };
  const [arena, ...others] = editorCategories;
  const [monsters, , ...rests] = arena!.subcategories;
  const words = { id: 'words', label: 'Words', kind: 'controls', controls: ['words.lines'] };
  return gameEditor(
    {
      ...board,
      lines,
      editor: ['action', 'arena', 'line.show', 'lines', 'rings', 'track'],
      pictures: { 1180: picture(1180, 820), 844: picture(844, 390), 390: picture(390, 844) },
      manifest: {
        ...manifest,
        controls: [...controls, control('words.lines', 'Lines', { kind: 'lines', maxLength }, {})],
        editorCategories: [{ ...arena, subcategories: [monsters, words, ...rests] }, ...others],
      } as never,
    },
    async (page) => {
      await page.locator('.ev .chiprow').getByRole('button', { name: 'Words', exact: true }).click(timeout);
      await page.locator('.ev .one').first().waitFor(timeout);
      await then(page);
    },
  );
};
const toEnd = async (page: Page) => {
  await rest(page);
  await page.locator('.ev .scr:has(.talks)').evaluate((list) => list.scrollTo(0, list.scrollHeight));
};
const own = { text: ROLLS, own: BREAD };

export const WORD_FIXTURES: Record<string, AppFixture> = {
  'editor-words': open(texts(BREAD), {}),
  'editor-words-changed': open(texts(ROLLS, own), { 'kit.1': ROLLS }, showLines),
  'editor-words-silent': open(texts(ROLLS, { ...own, voiced: true }), { 'kit.1': ROLLS }, showLines),
  'editor-words-gone': open(texts(BREAD), { 'ari.9': 'Nobody crosses after dark, {name}.' }, toEnd),
  'editor-words-none': open(texts(BREAD), {}, async (page) => {
    await page.getByRole('textbox', { name: 'Find a line' }).fill('dragon', timeout);
    await page.locator('.ev .talks .nothing').waitFor(timeout);
    await rest(page);
  }),
  'editor-words-open': open(texts(ROLLS, own), { 'kit.1': ROLLS }, async (page) => {
    await write(page);
    await showOpen(page);
  }),
  'editor-words-limit': open(
    texts(FULL, { text: FULL, own: BREAD }),
    { 'kit.1': FULL },
    async (page) => {
      await write(page);
      await showOpen(page);
    },
    FULL.length,
  ),
  'editor-words-narrowed': open(
    texts(BREAD),
    {},
    async (page) => {
      await page.locator('.ev .who').getByRole('button', { name: 'Kit', exact: true }).click(timeout);
      await page.locator('.ev .one textarea').waitFor(timeout);
      await showLines(page);
    },
    200,
  ),
  'editor-words-long': open(
    [...texts(LONG), { id: 'guard.1', text: 'Halt.', speaker: 'Die Wächterin am Nordtor' }],
    {},
  ),
};

/** On a low phone the drawing is scrolled to the lines. */
async function showLines(page: Page) {
  await rest(page);
  await toLines(page);
}
/** The same while the field keeps the focus, as on the drawing. */
async function showOpen(page: Page) {
  await page.mouse.move(0, 0);
  await toLines(page);
}
async function toLines(page: Page) {
  if (page.viewportSize()!.height > 400) return;
  await page.locator('.ev .scr:has(.talks)').evaluate((list) => {
    const lines = list.querySelector('.talks')!;
    list.scrollTop += lines.getBoundingClientRect().top - list.getBoundingClientRect().top;
  });
}
