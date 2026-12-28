import { expect, test, type Page } from '@playwright/test';
import type { ControlDecl } from '@ogm/contracts';

import type { Tuning } from '../../../packages/sdk/src/test/fixtures/tuned-design';
import type { TunedGameState } from './fixtures/tuned-game';
import { openShell } from './support/editor-shell';
import { serveSdkGame } from './support/sdk-game';
import { bridgeState, gameFrame } from './support/visibility';

/*
 * The settings of a cartridge game, in both editors. The panel shows what the running game reports, so a setting the
 * game does not get goes back to its old value on screen (#3805).
 */
test.use({ serviceWorkers: 'block', colorScheme: 'dark' });
test.skip(({ isMobile }) => isMobile, 'each test sets its own viewport');

const setting = (id: string, label: string, key: keyof Tuning, widget: ControlDecl['widget'], value: unknown) =>
  ({ id, label, scope: 'global', path: `/globals/tuning/${key}`, widget, default: value }) as ControlDecl;
const controls = [
  setting('tuning.startfloor', 'Start floor', 'startFloor', { kind: 'slider', min: 1, max: 6, step: 1 }, 1),
  setting('tuning.godmode', 'God mode', 'godMode', { kind: 'toggle' }, false),
  setting(
    'tuning.difficulty',
    'Difficulty',
    'difficulty',
    {
      kind: 'choice',
      options: [
        { value: 'normal', label: 'Normal' },
        { value: 'ragnarok', label: 'Ragnarok' },
      ],
    },
    'normal',
  ),
];
const run = { controls: controls.map(({ id }) => id), actions: [{ id: 'tuning.newrun', label: 'New run' }] };
const editors = {
  'the editor': {
    manifest: {
      editorCategories: [
        {
          ...{ id: 'tuning', label: 'Tuning', icon: 'sliders' },
          subcategories: [{ id: 'run', label: 'Run', kind: 'controls', ...run }],
        },
      ],
    },
    editor: '.ogm-board.ev',
  },
  'the earlier editor': {
    manifest: { editorCategories: undefined, editorPanels: [{ id: 'tuning', ...run }] },
    editor: '.dev-panel-host',
  },
};

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const floor = (page: Page) => page.getByRole('slider', { name: 'Start floor' });
const godMode = (page: Page) => page.getByRole('switch', { name: 'God mode' });
const mode = (page: Page, name: 'Play' | 'Edit') =>
  page.getByRole('group', { name: 'Mode' }).getByRole('button', { name, exact: true }).click();
const game = (page: Page) =>
  gameFrame(page)
    ?.evaluate(() => (window as unknown as { __tunedGame?(): TunedGameState }).__tunedGame?.())
    /* There is none while the page loads. */
    .catch(() => undefined);

async function openTuning(page: Page) {
  await expect.poll(() => bridgeState(page)).toBe('ready');
  await button(page, 'Tuning').click();
  await expect(floor(page)).toBeVisible();
}

/** The panel holds the values, and so does the run in the game. */
async function expectSettings(page: Page, tuning: Tuning) {
  await expect(floor(page)).toHaveValue(String(tuning.startFloor));
  await expect(godMode(page)).toBeChecked({ checked: tuning.godMode });
  const difficulty = button(page, tuning.difficulty === 'normal' ? 'Normal' : 'Ragnarok');
  await expect(difficulty).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => (await game(page))?.run).toEqual(tuning);
}

const shipped: Tuning = { startFloor: 1, godMode: false, difficulty: 'normal' };
const changed: Tuning = { startFloor: 2, godMode: true, difficulty: 'ragnarok' };

for (const [name, { manifest, editor }] of Object.entries(editors))
  for (const [held, viewport] of [
    ['desktop', { width: 1440, height: 900 }],
    ['phone', { width: 390, height: 844 }],
  ] as const)
    test(`a number, a switch and a choice show, play and undo in ${name} (${held})`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await openShell(page, 'Goblin Cellar', {
        manifest: { ...manifest, controls },
        editor,
        routes: () => serveSdkGame(page, 'tuned-game'),
      });
      await openTuning(page);
      await expectSettings(page, shipped);

      await floor(page).fill('2');
      await expect(button(page, 'Reset Start floor')).toBeEnabled();
      await godMode(page).click();
      await expect(button(page, 'Reset God mode')).toBeEnabled();
      await button(page, 'Ragnarok').click();
      await expect(button(page, 'Reset Difficulty')).toBeEnabled();
      await page.waitForTimeout(1500);
      await page.screenshot({ path: `${process.env.SHOT}-${name.replaceAll(' ', '-')}-${held}.png` });
      await expectSettings(page, changed);

      await page.reload();
      await openTuning(page);
      await expectSettings(page, changed);

      const { runs } = (await game(page))!;
      await button(page, 'New run').click();
      await expect.poll(() => game(page)).toMatchObject({ runs: runs + 1, run: changed });
      await mode(page, 'Play');
      await expect.poll(() => game(page)).toMatchObject({ mode: 'play', run: changed });
      await mode(page, 'Edit');
      await expect.poll(() => game(page)).toMatchObject({ mode: 'edit' });
      if (!(await floor(page).isVisible())) await button(page, 'Tuning').click();
      await expectSettings(page, changed);

      for (const label of ['Start floor', 'God mode', 'Difficulty']) {
        await button(page, `Reset ${label}`).click();
        await expect(button(page, `Reset ${label}`)).toHaveCount(0);
      }
      await expectSettings(page, shipped);
    });
