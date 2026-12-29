import { expect, test, type Page } from '@playwright/test';

import { arenaGame, openArena } from './support/editor-arena';

/* Issue 4442: presets over the arena's settings, in a running SDK game. The server is a list here;
   services/api/test/editor-saved.test.ts has the real one. */

// It loads the shell and an SDK game twice.
test.describe.configure({ timeout: 180_000 });

const slider = (id: string, label: string, fallback: number) => ({
  ...{ id, label, scope: 'global', path: `/globals/${id}`, applies: 'live', default: fallback },
  widget: { kind: 'slider', min: 0, max: 200, step: 1 },
});
const preset = (label: string, hearts: number, taken: number) => ({
  ...{ id: label.toLowerCase(), label, values: { 'hero.hearts': hearts, 'hero.taken': taken } },
});
const manifest = {
  controls: [slider('hero.hearts', 'Hearts', 5), slider('hero.taken', 'Damage taken', 100)],
  editorCategories: [
    {
      ...{ id: 'arena', label: 'Arena', icon: 'swords-crossed', canvas: 'arena' },
      subcategories: [
        {
          ...{ id: 'monsters', label: 'Monsters', icon: 'monster', kind: 'assets' },
          items: [{ id: 'goblin', label: 'Goblin Scout', thumb: 'media/editor/goblin-scout.png' }],
        },
      ],
      settings: {
        controls: ['hero.hearts', 'hero.taken'],
        presets: [preset('Gentle', 80, 50), preset('Normal', 5, 100), preset('Fierce', 3, 150)],
      },
    },
  ],
};
type Saved = { id: string; list: string; label: string; body: { values: Record<string, number> } };
async function servePresets(page: Page, saved: Saved[]) {
  await page.route('**/api/v1/games/game/editor/saved/preset**', (route) => {
    const request = route.request();
    if (request.method() === 'GET') return route.fulfill({ json: { saved } });
    const json = request.postDataJSON() as Omit<Saved, 'id'> & { deleted?: boolean };
    if (request.method() === 'POST') {
      saved.push({ ...json, id: `p${saved.length}` });
      return route.fulfill({ status: 201, json: saved.at(-1) });
    }
    const [gone] = saved.splice(
      saved.findIndex(({ id }) => request.url().endsWith(`/${id}`)),
      1,
    );
    return route.fulfill({ json: gone });
  });
}
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const lit = (page: Page) => page.getByRole('group', { name: 'Presets' }).getByRole('button', { pressed: true });
const globals = async (page: Page) => (await arenaGame(page)).globals;

for (const [held, viewport] of [
  ['as the device is held', undefined],
  ['on an iPad held sideways', { width: 1180, height: 820 }],
  ['on a phone held sideways', { width: 844, height: 390 }],
] as const)
  test(`a preset sets all its values in the running game, ${held}, and an own one is there after a reload`, async ({
    page,
  }) => {
    if (viewport) await page.setViewportSize(viewport);
    const saved: Saved[] = [];
    await openArena(page, manifest);
    await servePresets(page, saved);
    await button(page, 'Settings').click();
    await expect(lit(page)).toHaveText('Normal');
    await button(page, 'Gentle').click();
    await expect.poll(() => globals(page)).toMatchObject({ 'hero.hearts': 80, 'hero.taken': 50 });
    await expect(lit(page)).toHaveText('Gentle');
    await button(page, 'Undo').click();
    await expect(lit(page)).toHaveText('Normal');
    await expect.poll(() => globals(page)).toEqual({});

    const hearts = page.getByRole('slider', { name: 'Hearts', exact: true });
    await hearts.fill('30');
    await expect(lit(page)).toHaveCount(0);
    await button(page, 'Keep these values as a preset').click();
    const name = page.getByRole('textbox', { name: 'Preset name' });
    await expect(name).toBeFocused();
    await name.fill('Boss rush');
    await page.keyboard.press('Enter');
    /* It scrolls into the rail. */
    await expect(lit(page)).toHaveText('Boss rush');
    await expect(lit(page)).toBeInViewport({ ratio: 0.9 });
    expect(saved).toMatchObject([
      { list: 'arena/settings', body: { values: { 'hero.hearts': 30, 'hero.taken': 100 } } },
    ]);

    await page.reload();
    await button(page, 'Settings').click();
    await expect(button(page, 'Boss rush')).toBeAttached();
    await button(page, 'Change your presets').click();
    await button(page, 'Delete Boss rush').click();
    await expect(button(page, 'Bring Boss rush back')).toBeAttached();
    expect(saved).toEqual([]);
  });
