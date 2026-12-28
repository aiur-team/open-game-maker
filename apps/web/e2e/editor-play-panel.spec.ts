import { expect, test, type Page } from '@playwright/test';

import { arenaGame, card, cell, creator, middle, mode, openArena } from './support/editor-arena';

/* Issue 4435: a setting is changed while the fight runs, and what the play changed is kept or put back in one step. */

// It loads the shell and an SDK game.
test.describe.configure({ timeout: 180_000 });

const slider = (id: string, label: string, fallback: number) => ({
  ...{ id, label, scope: 'global', path: `/globals/${id}`, applies: 'live', default: fallback },
  widget: { kind: 'slider', min: 0, max: 10, step: 1 },
});
const controls = [slider('hero.hearts', 'Hearts', 5), slider('hero.shield', 'Shield holds', 4)];
const manifest = {
  controls,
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
        controls: ['hero.hearts', 'hero.shield'],
        actions: [
          { id: 'arena.spawn', label: 'Spawn' },
          { id: 'run.new', label: 'New run' },
        ],
      },
    },
  ],
  editor: {
    play: ['hero.hearts', 'test.still', 'arena.spawn'],
    test: [{ id: 'test.still', label: 'Enemies still', widget: { kind: 'toggle' }, default: false }],
  },
};
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const hearts = async (page: Page) => (await arenaGame(page)).globals['hero.hearts'];

for (const [held, viewport] of [
  ['as the device is held', undefined],
  ['on an iPad held sideways', { width: 1180, height: 820 }],
  ['on a phone held sideways', { width: 844, height: 390 }],
] as const)
  test(`a setting changes in the fight that runs, ${held}`, async ({ page }, { project }) => {
    if (viewport) await page.setViewportSize(viewport);
    const api = await openArena(page, manifest);
    const hand = await creator(page, project.name === 'phone');
    await card(page, 'Goblin Scout').click();
    await hand.tap(await cell(page, 2, 4));
    await mode(page, 'Play').click();
    await expect.poll(async () => (await arenaGame(page)).playing).toBe(true);

    const panel = page.getByRole('region', { name: 'Play settings', exact: true });
    await expect(panel, 'folded until it is opened').toHaveCount(0);
    await button(page, 'Play settings').click();
    await expect(panel.getByRole('slider')).toHaveCount(1);
    await expect(panel.getByRole('button')).toHaveText(['', 'Spawn', 'Clear all']);
    const { run } = await arenaGame(page);
    const track = panel.getByRole('slider', { name: 'Hearts' });
    const at = await middle(track);
    const box = (await track.boundingBox())!;
    await hand.drag(at, { x: box.x + box.width - 4, y: at.y });
    await expect.poll(() => hearts(page)).toBe(10);
    await expect(button(page, 'Discard')).toBeEnabled();
    const now = await arenaGame(page);
    expect(now.playing).toBe(true);
    expect(now.run, 'the same run').toBe(run);
    expect(now.arena![0]!.position[0], 'the goblin walks on').toBeGreaterThan(2);

    /* The keys are the game's again. */
    await page.keyboard.press('ArrowRight');
    await expect.poll(async () => (await arenaGame(page)).keys).toContain('ArrowRight');
    expect(await hearts(page)).toBe(10);

    await button(page, 'Spawn').click();
    await expect.poll(async () => (await arenaGame(page)).actions).toEqual(['arena.spawn']);
    expect((await arenaGame(page)).playing).toBe(true);
    await panel.getByRole('switch', { name: 'Enemies still' }).click();
    await expect.poll(async () => (await arenaGame(page)).tests).toEqual({ 'test.still': true });

    await button(page, 'Discard').click();
    await expect(button(page, 'Discard')).toHaveCount(0);
    await expect.poll(() => hearts(page)).not.toBe(10);
    expect(api.transactions.at(-1)).toMatchObject({
      label: 'Put back',
      commands: [{ op: 'reset', control: 'hero.hearts', targets: 'global' }],
    });

    /* Back in the editor, Undo reverses it, and the gear asks the same question. */
    await mode(page, 'Edit').click();
    await button(page, 'Undo').click();
    await expect.poll(() => hearts(page)).toBe(10);
    await button(page, 'Settings').click();
    await expect(page.getByText('1 changed', { exact: true })).toBeVisible();
    await button(page, 'Keep').click();
    await expect(page.getByText('1 changed', { exact: true })).toHaveCount(0);
    expect(await hearts(page)).toBe(10);
  });

test('a game that names nothing for play looks as before', async ({ page }) => {
  await openArena(page, { ...manifest, editor: { test: manifest.editor.test } });
  await mode(page, 'Play').click();
  await expect(mode(page, 'Play')).toHaveAttribute('aria-pressed', 'true');
  await expect(button(page, 'Play settings')).toHaveCount(0);
});
