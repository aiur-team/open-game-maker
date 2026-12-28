import { expect, test, type Page } from '@playwright/test';

import { cleanupSceneRoots } from '../../../services/api/test/scenes-fixture';
import { dragCard, dragPlaced } from '../../../packages/gm-cli/src/qa-editor-drag';
import { stageSpots } from '../../../packages/gm-cli/src/qa-editor-place';
import type { EditorRun } from '../../../packages/gm-cli/src/qa-editor-run';
import { arenaGame, card, openArena } from './support/editor-arena';
import { openNewScene } from './support/scene-editor';

/* `gm qa editor` drags in the editor itself, with a real finger and with the mouse (issue 4434). */
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
test.describe.configure({ timeout: 180_000 });
test.afterAll(cleanupSceneRoots);

/** As much of the check's run as its drags use. */
const runOn = (page: Page, touch: boolean) =>
  ({
    ...{ page, context: page.context(), size: { ...page.viewportSize()!, touch } },
    panel: page.locator('[data-editor-nav="bottom"], [data-editor-nav="right"]'),
  }) as unknown as EditorRun;

test('drags a card into the arena, moves it, and drags in another', async ({ page }, { project }) => {
  await openArena(page);
  const run = runOn(page, project.name === 'phone');
  const layout = async () => (await arenaGame(page)).arena?.map(({ position: [x, , z] }) => [x, z]) ?? [];
  const spots = async () => stageSpots(run);
  const spot = await dragCard(run, card(page, 'Goblin Brute'), spots, async () => (await layout()).length === 1);
  const [stood] = await layout();
  await dragPlaced(run, spot, async () => JSON.stringify(await layout()));
  expect(await layout()).not.toEqual([stood]);
  await page.locator('.ctop').getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(layout).toEqual([stood]);
  await dragCard(run, card(page, 'Goblin Scout'), spots, async () => (await layout()).length === 2, spot);
});

test('drags a card onto a map scene and moves the piece', async ({ page }, { project }) => {
  const { call } = await openNewScene(page, ['floor']);
  const run = runOn(page, project.name === 'phone');
  const save = page.locator('.map-save');
  const drawn = async () => {
    if (await save.isEnabled()) await save.click();
    await expect(save).toBeDisabled();
    const { doc } = await call<{ doc: { objects: object } }>('GET', '/editor/scenes/scene-1');
    return JSON.stringify(doc.objects);
  };
  const spot = await dragCard(
    run,
    card(page, 'Floor'),
    () => stageSpots(run),
    () => save.isEnabled(),
  );
  const stood = await drawn();
  expect(stood).not.toBe('{}');
  await dragPlaced(run, spot, drawn);
  await page.locator('.ctop').getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(drawn).toBe(stood);
});
