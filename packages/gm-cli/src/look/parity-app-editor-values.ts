import { type AppFixture } from './parity-app-logo.js';
import { placeBrute } from './parity-app-editor-arena.js';
import { control, gameEditor, slider, timeout } from './parity-app-editor-game.js';
import { game, hero } from './parity-app-editor-lists.js';

/** prototypes/ui/editor-values: settings with more than one number, above the hero's, over a place of plain shapes. */
type Page = Parameters<AppFixture['arrive']>[0];
type Setting = { id: string; default: unknown };
const goblins = control(
  'run.goblins',
  'Goblins',
  { kind: 'curve', min: 1, max: 14, step: 1, shape: 'rising', length: 9, axis: 'Floor' },
  [2, 4, 5, 6, 7, 8, 9, 10, 11],
);
const fall = control(
  'blocks.fall',
  'Fallgeschwindigkeit der Blöcke',
  { kind: 'curve', min: 1, max: 60, step: 1, shape: 'falling', length: 15, axis: 'Level' },
  [48, 43, 38, 33, 28, 24, 20, 17, 14, 11, 9, 7, 6, 5, 4],
);
/* The drawing rounds the knobs' places down to whole percents. */
const END = 9.1;
const floors = control('run.floors', 'Floors', slider(1, END, undefined, 1), 9);
const start = {
  ...control('run.start', 'Start floor', slider(1, END, undefined, 1), 1),
  below: { control: 'run.floors' },
};
const table = (id: string, name: string, columns: object[], rows: object[]) =>
  control(id, name, { kind: 'table', rowLabel: 'label', columns }, rows);
const chest = (name: string, first: string) =>
  table(
    'loot.chest',
    name,
    [{ key: 'weight', label: 'Weight', widget: slider(0, 10, undefined, 1), share: true }],
    [
      { label: first, weight: 2 },
      { label: 'Fire potion', weight: 4 },
      { label: 'Food', weight: 4 },
      { label: 'Coins', weight: 0 },
    ],
  );
const enemies = (...keys: string[]) =>
  table(
    'run.enemies',
    'Enemies',
    keys.map((key) => ({
      key,
      label: key,
      widget: key === 'Speed' ? slider(0, 2, '×', 0.1) : slider(0, 14, undefined, 1),
    })),
    ['Scout', 'Brute', 'Chief', 'Archer', 'Shaman'].map((label, at) => ({
      ...{ label, Damage: 2, Reach: 1, Coins: 3 },
      ...{ Health: [2, 8, 12, 3, 4][at], Speed: [1.4, 0.8, 1, 1.1, 0.9][at] },
    })),
  );
const NAMES = ['Warlord', 'Reaver', 'Brute', 'Marksman', 'Blademaster'];
const bosses = (...who: string[]) => who.map((boss, at) => ({ label: `Boss ${at + 1}`, boss }));
const boss = table(
  'run.bosses',
  'Bosses',
  [
    {
      key: 'boss',
      label: 'Boss',
      widget: { kind: 'choice', options: NAMES.map((name) => ({ value: name, label: name })) },
    },
  ],
  bosses('Warlord', 'Brute', 'Reaver', 'Marksman', 'Blademaster'),
);
/** The scene of the drawing, from its scene.js. */
const picture = (width: number, height: number) => ({
  file: `/apps/web/design-parity/editor-courtyard/${width}x${height}.svg`,
  css: `left:0;top:0;width:${width}px;height:${height}px`,
});

/** The names on the drawing with long words. */
const LONG: Record<string, string> = {
  'hero.hearts': 'Lebenspunkte des Helden',
  'hero.damagetaken': 'Schadensverringerung',
};

const mercy = {
  ...{ id: 'mercy', label: 'Mercy' },
  targets: [
    { control: 'hero.hearts', from: 2, to: 8 },
    { control: 'hero.damagetaken', from: 150, to: 50 },
  ],
};

const open = (
  own: Setting[],
  globals: object,
  then: (page: Page) => Promise<void>,
  { names = {}, dials = [] }: { names?: Record<string, string>; dials?: object[] } = {},
) => {
  const board = game(globals) as ReturnType<typeof game> & {
    manifest: { controls: { id: string }[]; editorCategories: { settings?: object }[] };
  };
  const [arena, ...others] = board.manifest.editorCategories;
  return gameEditor(
    {
      ...board,
      pictures: {
        1180: picture(1180, 820),
        844: picture(844, 390),
        390: picture(390, 844),
        1440: picture(1440, 900),
      },
      manifest: {
        ...board.manifest,
        controls: [
          ...board.manifest.controls.map((one) => ({ ...one, ...(one.id in names && { label: names[one.id] }) })),
          ...own,
        ],
        editorCategories: [
          { ...arena, settings: { controls: [...own, ...hero].map(({ id }) => id), dials } },
          ...others,
        ],
      } as never,
    },
    async (page) => {
      const { width, height } = page.viewportSize()!;
      await placeBrute(page, width * 0.4, height * 0.24);
      if (width >= 1180) {
        const values = page.locator('.ev .rp .sect .hd');
        await values.waitFor(timeout);
        await page
          .getByRole('application', { name: 'Select on the canvas' })
          .click({ position: { x: width * 0.2, y: height * 0.7 }, ...timeout });
        await values.waitFor({ state: 'detached', ...timeout });
      }
      await page.locator('.ev .chiprow').getByRole('button', { name: 'Settings', exact: true }).click(timeout);
      await page.locator('.ev .set .ogm-dev-control').first().waitFor(timeout);
      /* The arena's own buttons are on a board of their own, V2SettingsArena, and not on this one. */
      for (const name of ['Reset layout', 'Load layout'])
        await page
          .locator('.ev .set .two')
          .filter({ has: page.getByRole('button', { name, exact: true }) })
          .evaluate((row: HTMLElement) => row.style.setProperty('display', 'none'), undefined, timeout);
      await then(page);
    },
  );
};
/** A tap on a point of the curve. */
const pick = (at: number, of: number) => async (page: Page) => {
  const { width } = (await page.locator('.ogm-curve-plot').boundingBox(timeout))!;
  await page
    .locator('.ogm-curve-plot')
    .click({ position: { x: 10 + ((width - 20) / of) * (at + 0.5), y: 12 }, ...timeout });
};

export const VALUE_FIXTURES: Record<string, AppFixture> = {
  'editor-curve': open([goblins], {}, async () => {}),
  'editor-curve-picked': open([goblins], {}, pick(4, 9)),
  'editor-curve-changed': open([goblins], { 'run.goblins': [2, 4, 5, 10, 10, 10, 10, 10, 11] }, pick(3, 9)),
  'editor-curve-long': open(
    [fall],
    { 'blocks.fall': [48, 43, 38, 33, 28, 24, 12, 12, 12, 11, 9, 7, 6, 5, 4] },
    pick(6, 15),
  ),
  'editor-table-one': open([chest('Chests', 'Health potion')], {}, async () => {}),
  'editor-table-long': open(
    [chest('Inhalt der Schatztruhen', 'Heiltrank der Genesung')],
    {},
    (page) => page.evaluate(() => void (document.documentElement.lang = 'de')),
    { names: LONG },
  ),
  'editor-table-two': open(
    [enemies('Health', 'Speed')],
    {
      'run.enemies': (enemies().default as object[]).map((row, at) => (at === 1 ? { ...row, Health: 9 } : row)),
    },
    async () => {},
  ),
  'editor-table-five': open([enemies('Health', 'Damage', 'Speed', 'Reach', 'Coins')], {}, (page) =>
    page.locator('.ogm-table-chips').getByRole('button', { name: 'Speed', exact: true }).click(timeout),
  ),
  'editor-table-choice': open([boss], { 'run.bosses': bosses(...NAMES) }, async () => {}),
  'editor-dial': open([], {}, async () => {}, { dials: [mercy] }),
  'editor-dial-off': open([], { 'hero.hearts': 8 }, async () => {}, { dials: [mercy] }),
  /* The finger is still down. */
  'editor-linked': open([floors, start], { 'run.floors': 8, 'run.start': 6 }, async (page) => {
    const track = (await page.getByRole('slider', { name: 'Floors', exact: true }).boundingBox(timeout))!;
    const x = (value: number) => track.x + 13 + (track.width - 26) * ((value - 1) / (END - 1));
    await page.mouse.move(x(8), track.y + track.height / 2);
    await page.mouse.down();
    await page.mouse.move(x(4), track.y + track.height / 2, { steps: 4 });
    await page.locator('.ogm-slider-was').waitFor(timeout);
  }),
};
