import { BoardPicture, type AppFixture } from './parity-app-logo.js';
import { cellar, filled, placeBrute } from './parity-app-editor-arena.js';
import { control, gameEditor, rest, slider, timeout, type BoardGame } from './parity-app-editor-game.js';

/** prototypes/ui/editor-presets: the game's presets over the arena's settings, and a longer list of its goblins. */
const FILES = '/prototypes/ui/editor-presets/assets';
export const hero = [
  control('hero.hearts', 'Hearts', slider(1, 8), 5),
  control('hero.damagetaken', 'Damage taken', slider(25, 200, '%', 25), 100),
  control('hero.potion', 'Potion heals', slider(1, 8), 3),
  control('hero.shield', 'Shield holds', slider(3, 10), 5),
];
const goblins = [
  ['Scout', 2, 0.5, 1.55],
  ['Brute', 3, 1, 1.35],
  ['Chief', 5, 2, 1.7],
].flatMap(([group, health, damage, speed]) => {
  const id = `goblin.${String(group).toLowerCase()}`;
  return [
    { ...control(`${id}.health`, 'Health', slider(0, 20), health), group, applies: 'next' },
    { ...control(`${id}.damage`, 'Damage', slider(0, 100 / 38, undefined, 0.5), damage), group },
    { ...control(`${id}.speed`, 'Speed', slider(0.5, 3, undefined, 0.05), speed), group, tier: 'advanced' },
  ];
});
const manifest = cellar.manifest as unknown as {
  editorCategories: { subcategories: object[] }[];
  controls: object[];
};
const [arena, ...others] = manifest.editorCategories;
const BUILD = '/api/v1/artifacts/media/d/cellar/b_01BX5ZZKBKACTAV9WEVGEMMVRZ/media/editor';
export const game = (globals: object, isGoblins = false): BoardGame => {
  const chips = arena!.subcategories;
  const chip = {
    ...{ id: 'goblins', label: 'Goblins', icon: 'monster', kind: 'controls' },
    controls: goblins.map(({ id }) => id),
  };
  const released = { schemaVersion: 1, globals: {}, entities: {} };
  return {
    ...cellar,
    manifest: {
      ...manifest,
      editor: { next: 'Next floor' },
      controls: [...manifest.controls, ...hero, ...goblins],
      editorCategories: [
        {
          ...arena!,
          subcategories: isGoblins ? [chips[0], chip, ...chips.slice(1)] : chips,
          settings: {
            controls: hero.map(({ id }) => id),
            presets: [
              { id: 'gentle', label: 'Gentle', values: { 'hero.hearts': 8, 'hero.damagetaken': 50 } },
              { id: 'normal', label: 'Normal', values: { 'hero.hearts': 5, 'hero.damagetaken': 100 } },
              { id: 'fierce', label: 'Fierce', values: { 'hero.hearts': 3, 'hero.damagetaken': 150 } },
            ],
          },
        },
        ...others,
      ],
    } as never,
    pictures: {
      390: { file: `${FILES}/scene-390x844.jpg`, css: filled(390, 844) },
      844: { file: `${FILES}/scene-844x390.jpg`, css: 'left:-200px;top:0;width:1044px;height:390px;object-fit:cover' },
      1440: { file: `${FILES}/gc-desktop.jpg`, css: filled(1440, 900) },
    },
    /* Out of view, as on the drawing. */
    placed: undefined,
    design: { doc: { ...released, globals }, released, overrides: Object.keys(globals).map((id) => `${id}@global`) },
    get: {
      ...cellar.get,
      [`${BUILD}/arena.jpg`]: new BoardPicture(`${FILES}/cat-gc-arena.jpg`),
      [`${BUILD}/map.jpg`]: new BoardPicture(`${FILES}/cat-gc-map.jpg`),
    },
  };
};
const settings = (globals: object, then?: AppFixture['arrive']) =>
  gameEditor(game(globals), async (page) => {
    /* Reset layout and Clear all have something to take out. */
    const { width, height } = page.viewportSize()!;
    await placeBrute(page, width * 0.4, height * 0.24);
    /* Its values are not on the drawing. */
    if (width >= 1180) {
      const values = page.locator('.ev .rp .sect .hd');
      await values.waitFor(timeout);
      await page.locator('.ev button[aria-label="Undo"]:enabled').waitFor(timeout);
      await page
        .getByRole('application', { name: 'Select on the canvas' })
        .click({ position: { x: width * 0.2, y: height * 0.7 }, ...timeout });
      await values.waitFor({ state: 'detached', ...timeout });
    }
    await page.locator('.ev .chiprow').getByRole('button', { name: 'Settings', exact: true }).click(timeout);
    await page.getByRole('group', { name: 'Presets' }).waitFor(timeout);
    /* They wait for what was saved before. */
    for (const name of ['Keep these values as a preset', 'Load layout'])
      await page
        .locator('.ev button:enabled')
        .and(page.getByRole('button', { name, exact: true }))
        .waitFor(timeout);
    await (then ?? rest)(page);
  });
const changed = (then?: AppFixture['arrive']) =>
  gameEditor(
    game({ 'goblin.brute.health': 6, 'goblin.brute.speed': 1.8, 'goblin.chief.damage': 1.5 }, true),
    async (page) => {
      await page.getByRole('button', { name: 'Goblins', exact: true }).click(timeout);
      await page
        .getByRole('group', { name: 'Show' })
        .getByRole('button', { name: /^Changed/ })
        .click(timeout);
      await rest(page);
      await then?.(page);
    },
  );
/** prototypes/ui/editor-time: what the game offers while its creator plays, over the same picture. */
const base = game({}) as BoardGame & { manifest: { editorCategories: { settings: object }[] } };
const [first, ...others_] = base.manifest.editorCategories;
const running: BoardGame = {
  ...base,
  manifest: {
    ...base.manifest,
    capabilities: ['safe-area'],
    editor: {
      play: ['hero.hearts', 'hero.damagetaken', 'test.safe', 'test.still', 'arena.spawn'],
      test: [
        { id: 'test.safe', label: "Can't die", widget: { kind: 'toggle' }, default: true },
        { id: 'test.still', label: 'Enemies still', widget: { kind: 'toggle' }, default: false },
      ],
      moments: ['First goblins', 'Low on hearts', 'Chief at the gate', 'Boss floor', 'Treasure room'].map((label) => ({
        label,
        scenario: label.toLowerCase().replaceAll(' ', '-'),
      })),
    },
    editorCategories: [
      { ...first!, settings: { ...first!.settings, actions: [{ id: 'arena.spawn', label: 'Spawn' }] } },
      ...others_,
    ],
  } as never,
  editor: ['action', 'arena', 'mark', 'test', 'time', 'track'],
};
const plays = (then: AppFixture['arrive']) =>
  gameEditor(running, async (page) => {
    const { width, height } = page.viewportSize()!;
    await placeBrute(page, width * 0.4, height * 0.24);
    await page.getByRole('group', { name: 'Mode' }).getByRole('button', { name: 'Play' }).click(timeout);
    await page.getByRole('button', { name: 'Play settings', exact: true }).waitFor(timeout);
    await then(page);
    await rest(page);
  });
const opened = (then: AppFixture['arrive']) =>
  plays(async (page) => {
    await page.getByRole('button', { name: 'Play settings', exact: true }).click(timeout);
    await then(page);
  });
const mix = { 'hero.hearts': 7, 'hero.damagetaken': 75 };

export const LIST_FIXTURES: Record<string, AppFixture> = {
  'editor-presets': settings({}),
  'editor-presets-none': settings(mix, rest),
  'editor-presets-name': settings(mix, async (page) => {
    await page.getByRole('button', { name: 'Keep these values as a preset' }).click(timeout);
    await page.getByRole('textbox', { name: 'Preset name' }).fill('Boss rush', timeout);
  }),
  'editor-play-folded': plays(async () => {}),
  'editor-play-quarter': opened((page) => page.getByRole('button', { name: 'Quarter speed' }).click(timeout)),
  'editor-play-moments': opened((page) => page.getByRole('button', { name: 'Go to', exact: true }).click(timeout)),
  'editor-changed': changed(),
  'editor-compare': changed(async (page) => {
    await page.getByRole('button', { name: 'Compare' }).hover(timeout);
    await page.mouse.down();
    await page.locator('.ogm-dev-control[data-compared]').first().waitFor(timeout);
  }),
};
