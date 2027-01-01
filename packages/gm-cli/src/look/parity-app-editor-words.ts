import { type AppFixture } from './parity-app-logo.js';
import { control, gameEditor, rest, timeout } from './parity-app-editor-game.js';
import { game } from './parity-app-editor-lists.js';

/** prototypes/ui/editor-words: what three people say, over a place of plain shapes. */
type Page = Parameters<AppFixture['arrive']>[0];
type Text = { id: string; text: string; speaker?: string; shown?: true; own?: string; voiced?: true };
type Changed = Record<string, string | { text: string; speaker: string }>;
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

/** Kit, once more over the ring at the feet: it lies behind whoever stands on the floor. */
const KIT = { 1180: [422, 388], 844: [250, 201], 390: [195, 216] } as const;
const kit = (width: keyof typeof KIT, height: number) => ({
  ...picture(width, height),
  file: `/apps/web/design-parity/editor-courtyard/kit-${width}x${height}.svg`,
  at: KIT[width],
});

/** The drawing's text box (prototype.html, .speech), with what is on screen in it. */
const speech = ([first]: Text[], place: string) =>
  `<div style="position:fixed;box-sizing:border-box;border-radius:12px;padding:10px 14px;background:#151a2b;border:3px solid #e9e4d2;color:#fff;font:700 16px/1.35 ui-monospace,Menlo,monospace;${place}">${first!.text.replaceAll('{name}', 'Kim')}</div>`;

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
  const [monsters, items, environment] = arena!.subcategories;
  const words = { id: 'words', label: 'Words', kind: 'controls', controls: ['words.lines'] };
  return gameEditor(
    {
      ...board,
      lines,
      over: {
        1180: speech(lines, 'left:96px;top:96px;width:640px'),
        844: speech(lines, 'left:76px;top:66px;width:400px;font-size:14px'),
        390: speech(lines, 'left:68px;top:134px;right:12px;font-size:13px;padding:6px 10px'),
      },
      editor: ['action', 'arena', 'line.show', 'lines', 'pick', 'rings', 'track'],
      placed: { 1180: kit(1180, 820), 844: kit(844, 390), 390: kit(390, 844) },
      picks: { id: 'npc:kit', kind: 'entity', prefab: 'kit', name: 'Kit', lines: ['kit.1', 'kit.2', 'kit.3'] },
      pictures: { 1180: picture(1180, 820), 844: picture(844, 390), 390: picture(390, 844) },
      manifest: {
        ...manifest,
        controls: [...controls, control('words.lines', 'Lines', { kind: 'lines', maxLength }, {})],
        editorCategories: [{ ...arena, subcategories: [monsters, words, items, environment] }, ...others],
      } as never,
    },
    async (page) => {
      await page.locator('.ev .chiprow').getByRole('button', { name: 'Words', exact: true }).click(timeout);
      await page.locator('.ev .one').first().waitFor(timeout);
      await then(page);
    },
  );
};
/** The drawing ends with the line that is gone. The app's two buttons follow below it. */
const toEnd = async (page: Page) => {
  await rest(page);
  await page.locator('.ev .scr:has(.talks)').evaluate((list) => {
    const last = [...list.querySelectorAll('.talks .said')].at(-1)!;
    list.scrollTop += last.getBoundingClientRect().bottom - list.getBoundingClientRect().bottom;
  });
};
const own = { text: ROLLS, own: BREAD };

export const WORD_FIXTURES: Record<string, AppFixture> = {
  'editor-words': open(texts(BREAD), {}),
  'editor-words-changed': open(texts(ROLLS, own), { 'kit.1': ROLLS }, showLines),
  'editor-words-silent': open(texts(ROLLS, { ...own, voiced: true }), { 'kit.1': ROLLS }, showLines),
  'editor-words-gone': open(
    texts(BREAD),
    { 'ari.9': { text: 'Nobody crosses after dark, {name}.', speaker: 'Ari' } },
    toEnd,
  ),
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
      const [x, feet] = KIT[page.viewportSize()!.width as keyof typeof KIT];
      await page.mouse.click(x, feet - 20);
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
