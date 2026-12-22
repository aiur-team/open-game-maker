import { expect, test, type Page } from '@playwright/test';

import { openShell } from './support/editor-shell';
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
  await openShell(page, 'Goblin Cellar');
  await expect.poll(() => bridgeState(page)).toBe('ready');
  await button(page, 'Settings').click();
  await expect(damage(page)).toHaveValue('1');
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

  /* In a short phone window the open drawer reaches over Undo, so put it away first. */
  await button(page, 'Collapse the panel').click();
  await button(page, 'Undo').click();
  await expect.poll(() => game(page)).toMatchObject({ instance: before.instance, damage: undefined });
  await page.getByRole('button', { name: /^(Expand|Show) the panel$/u }).click();
  await expect(damage(page)).toHaveValue('1');
  await expect(button(page, 'Reset Damage')).toHaveCount(0);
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

test('Save as default asks for the changed settings to become the game’s own', async ({ page }) => {
  await openSettings(page);
  let asked = '';
  await page.route('**/api/v1/jobs', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    asked = route.request().postData() ?? '';
    await route.fulfill({ status: 201, json: { id: 'j_01BX5ZZKBKACTAV9WEVGEMMVRZ', state: 'queued' } });
  });
  await damage(page).fill('2');
  await expect(button(page, 'Save as default')).toBeEnabled();
  await button(page, 'Save as default').click();
  await expect.poll(() => asked).toContain('as game defaults');
  expect(asked).toContain('combat.damage');
  expect(asked).not.toContain('combat.hitstop');
});

test('arrow keys and a controller step a slider and reach both buttons', async ({ page }) => {
  await openSettings(page);
  await damage(page).focus();
  await page.keyboard.press('ArrowRight');
  await expect(damage(page)).toHaveValue('1.1');
  await press(page, 'ArrowRight');
  await expect(damage(page)).toHaveValue('1.2');
  await expect(button(page, 'Save as default')).toBeEnabled();

  await button(page, 'Save as default').focus();
  await press(page, 'ArrowLeft');
  await expect(button(page, 'Revert')).toBeFocused();
  await press(page, 'ArrowRight');
  await expect(button(page, 'Save as default')).toBeFocused();
  await press(page, 'ArrowLeft');
  await page.keyboard.press('Enter');
  await expect(damage(page)).toHaveValue('1');
});
