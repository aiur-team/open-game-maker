import { expect, test, type Page } from '@playwright/test';

import { openShell } from './support/editor-shell';
import { buildId } from './support/mock-game-api';
import { bridgeState, gameFrame } from './support/visibility';

test.use({ serviceWorkers: 'block' });

type Fixture = { instance: string; applies: { doc: { globals: Record<string, unknown> }; patches: unknown[] }[] };
/** What the running game was told, and which run of it that is. A reload would be another instance. */
const game = (page: Page) =>
  gameFrame(page)!.evaluate(() => {
    const { instance, applies } = (window as unknown as { __fixture: Fixture }).__fixture;
    return { instance, damage: applies.at(-1)?.doc.globals['combat.damage'], changes: applies.length };
  });
const damage = (page: Page) => page.getByRole('slider', { name: 'Damage', exact: true });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function openSettings(page: Page) {
  const api = await openShell(page, 'Goblin Cellar');
  await expect.poll(() => bridgeState(page)).toBe('ready');
  await button(page, 'Settings').click();
  await expect(damage(page)).toHaveValue('1');
  return api;
}
/** Keep the pointer down, as a thumb does, so what the game shows meanwhile can be asked. */
async function drag(page: Page, to: number) {
  const track = (await damage(page).boundingBox())!;
  const y = track.y + track.height / 2;
  await page.mouse.move(track.x + track.width * 0.2, y);
  await page.mouse.down();
  await page.mouse.move(track.x + track.width * to, y, { steps: 5 });
}
/** A controller's D-pad, as the app sends it. */
const press = (page: Page, key: string) =>
  page.evaluate(
    (name) =>
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }),
      ),
    key,
  );
const saves = (page: Page) => {
  const bodies: { commands: { control: string; value?: unknown; op: string }[] }[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/transactions')) bodies.push(request.postDataJSON());
  });
  return bodies;
};

test('a changed setting reaches the running game without a reload, and Undo takes it back', async ({ page }) => {
  const saved = saves(page);
  await openSettings(page);
  const before = await game(page);

  await drag(page, 0.8);
  const value = Number(await damage(page).inputValue());
  expect(value).toBeGreaterThan(1.5);
  await expect.poll(() => game(page)).toMatchObject({ instance: before.instance, damage: value });
  expect(saved).toEqual([]);

  await page.mouse.up();
  await expect.poll(() => saved.length).toBe(1);
  expect(saved[0]!.commands).toEqual([{ op: 'set', control: 'combat.damage', targets: 'global', value }]);
  await expect(button(page, 'Reset Damage')).toBeEnabled();
  await expect(damage(page)).toHaveValue(String(value));
  expect(await game(page)).toMatchObject({ instance: before.instance, damage: value });

  await button(page, 'Undo').click();
  await expect(damage(page)).toHaveValue('1');
  await expect(button(page, 'Reset Damage')).toHaveCount(0);
  await expect.poll(() => game(page)).toMatchObject({ instance: before.instance, damage: undefined });
});

test('Revert puts every setting of the category back', async ({ page }) => {
  await openSettings(page);
  const { instance } = await game(page);
  await expect(button(page, 'Revert')).toBeDisabled();
  await damage(page).fill('2');
  await page.getByRole('switch', { name: 'Enemy AI' }).click();
  await expect(button(page, 'Reset Enemy AI')).toBeEnabled();
  await expect.poll(() => game(page)).toMatchObject({ instance, damage: 2 });

  await button(page, 'Revert').click();
  await expect(damage(page)).toHaveValue('1');
  await expect(page.getByRole('switch', { name: 'Enemy AI' })).toBeChecked();
  await expect.poll(() => game(page)).toMatchObject({ instance, damage: undefined });
  await expect(button(page, 'Revert')).toBeDisabled();
});

test('Save as default makes a version of what its list shows, without an agent job', async ({ page }) => {
  const api = await openSettings(page);
  const jobs: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/api/v1/jobs')) jobs.push(request.url());
  });
  let published: { buildId: string; rev: number } | undefined;
  await page.route('**/api/v1/games/game/publish-preview*', (route) =>
    route.fulfill({
      json: {
        version: '1.0.1',
        rev: api.headRev,
        changelog: { summary: 'Damage', items: [{ kind: 'change', text: 'Damage' }] },
      },
    }),
  );
  await page.route('**/api/v1/games/game/publish', async (route) => {
    published = route.request().postDataJSON();
    await route.fulfill({ status: 201, json: { id: 'rel_2', version: '1.0.1' } });
  });
  /* Once published, players have the value. */
  await page.route('**/api/v1/games/game/branches/main/editor/baseline', (route) => {
    const key = 'combat.damage@global';
    const doc = (globals: object) => ({ schemaVersion: 1, globals, entities: {} });
    const live = published && {
      ...{ releaseId: 'rel_2', version: '1.0.1', keys: [key], doc: doc({ 'combat.damage': 2 }) },
    };
    return route.fulfill({
      json: { rev: api.headRev, buildId, doc: doc({}), overrides: [key], released: true, live: live ?? null },
    });
  });
  await damage(page).fill('2');
  await expect(button(page, 'Save as default')).toBeEnabled();
  await button(page, 'Save as default').click();
  const dialog = page.getByRole('dialog', { name: 'Publish 1.0.1' });
  await expect(dialog.getByRole('textbox', { name: 'What changed' })).toHaveValue(/Damage/u);
  await dialog.getByRole('button', { name: 'Publish 1.0.1' }).click();
  await expect(dialog).toHaveCount(0);
  expect(published).toMatchObject({ buildId, rev: api.headRev });
  expect(jobs).toEqual([]);

  await expect(button(page, 'Reset Damage')).toHaveCount(0);
  await expect(button(page, 'Save as default')).toBeDisabled();
  await damage(page).fill('3');
  await button(page, 'Reset Damage').click();
  await expect(damage(page)).toHaveValue('2');
  await expect(button(page, 'Save as default')).toBeDisabled();
});

test('arrow keys and a controller step a slider and reach the buttons', async ({ page }) => {
  await openSettings(page);
  await damage(page).focus();
  await page.keyboard.press('ArrowRight');
  await expect(damage(page)).toHaveValue('1.1');
  await press(page, 'ArrowRight');
  await expect(damage(page)).toHaveValue('1.2');
  await expect(button(page, 'Save as default')).toBeEnabled();

  /* V2SettingsArena ends in Revert and Save layout. Under them are the grid, then Compare and Save as default. */
  await button(page, 'Revert').focus();
  for (let row = 0; row < 3; row += 1) await press(page, 'ArrowDown');
  await expect(button(page, 'Save as default')).toBeFocused();
  await press(page, 'ArrowLeft');
  await expect(button(page, 'Compare')).toBeFocused();
  await press(page, 'ArrowRight');
  await expect(button(page, 'Save as default')).toBeFocused();
  await press(page, 'ArrowLeft');
  await expect(button(page, 'Compare')).toBeFocused();
  for (let row = 0; row < 3; row += 1) await press(page, 'ArrowUp');
  await expect(button(page, 'Revert')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(damage(page)).toHaveValue('1');
});
