import { expect, test, type Page } from '@playwright/test';

import type { EditorCategory } from '@ogm/contracts';

import { outlines } from '../../../packages/contracts/test/editor-outlines';
import { cleanupSceneRoots } from '../../../services/api/test/scenes-fixture';
import { card } from './support/editor-arena';
import { openNewScene, openSceneEditor } from './support/scene-editor';
import { gameFrame } from './support/visibility';

/* What a creator ran into on the first walk through Editor v2 on the public site (#3834). */
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
test.describe.configure({ timeout: 180_000 });
test.afterAll(cleanupSceneRoots);

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test('a piece pressed onto the game says that a scene comes first, and leads to the scenes', async ({ page }) => {
  /* Goblin Cellar's Map shows the running game until a scene is open, and the game takes no pieces. */
  const editorCategories = (outlines['Goblin Cellar'].categories as EditorCategory[]).map((category) =>
    category.id === 'map' ? { ...category, canvas: 'level' as const } : category,
  );
  await openSceneEditor(page, [], { editorCategories });
  await button(page, 'Floors & walls').click();
  await card(page, 'Wall').click();
  const notice = page.getByText('Open a scene first.');
  await expect(notice).toHaveCount(0);

  const { width, height } = page.viewportSize()!;
  await page.mouse.click(width * 0.4, height * 0.4);
  await expect(page.locator('.ev-canvas .gst')).toHaveAttribute('data-refused', 'true');
  await expect(notice).toBeInViewport({ ratio: 1 });
  await button(page, 'Open scenes').click();
  await expect(button(page, 'New scene')).toBeVisible();
  await expect(notice).toHaveCount(0);
});

test('a scene’s row says what is on its canvas, also before it is saved', async ({ page }) => {
  const { cell } = await openNewScene(page, ['wall']);
  const row = page.getByRole('region', { name: 'Draft scenes' }).getByRole('button', { name: /^Crypt hall/u });
  const note = row.locator('.ab-tsub');
  const scenes = button(page, 'Scenes');
  await scenes.click();
  /* V2SceneNew.dc.html: one with nothing on it yet is a plain draft. */
  await expect(note).toHaveText('Draft');

  await button(page, 'Floors & walls').click();
  await card(page, 'Wall').click();
  const { x, y } = await cell(8, 7);
  await page.mouse.click(x, y);
  await expect(button(page, 'Save')).toBeEnabled();
  await scenes.click();
  /* The game looks at the drawing itself (#4458), so the creator need not save to hear what is missing. */
  await expect(row).toContainText('Draft: no doorway');
  await expect(button(page, 'Save')).toBeEnabled();

  await button(page, 'Undo').click();
  await expect(note).toHaveText('Draft');
  await button(page, 'Redo').click();
  await button(page, 'Save').click();
  await expect(button(page, 'Saved')).toBeVisible();
  await expect(row).toContainText('Draft: no doorway');
});

for (const turned of [false, true])
  for (const marked of [true, false])
    test(`${marked ? 'a marked HUD is below the bars in Edit' : 'a HUD with no mark stays'}, and the game stays at Play${turned ? ', turned' : ''}`, async ({
      page,
    }) => {
      const { width, height } = page.viewportSize()!;
      if (turned) await page.setViewportSize({ width: height, height: width });
      await openSceneEditor(page, []);
      const hearts = gameFrame(page)!.locator('#hearts');
      /* As every game published before `data-gm-hud` is. */
      if (!marked) await hearts.evaluate((element) => element.removeAttribute('data-gm-hud'));
      const top = () => hearts.evaluate((element) => element.getBoundingClientRect().top);
      const frame = () => page.locator('.game-frame').boundingBox();
      const bar = async () => {
        const boxes = await page
          .locator('.ev .ctop .r > *')
          .evaluateAll((items) => items.map((item) => item.getBoundingClientRect().bottom));
        return Math.max(...boxes);
      };
      const belowBar = () => expect.poll(async () => (await top()) - (await bar())).toBeGreaterThanOrEqual(0);
      /* Below the top bar already: the host said so before Play. */
      await expect.poll(top).toBeGreaterThanOrEqual(66);
      await expect(hearts).toBeVisible();
      /* The bars have a second row while edited (#5174). */
      if (marked) await belowBar();
      const edited = { top: await top(), frame: await frame() };
      await button(page, 'Play').click();
      await expect(hearts).toBeVisible();
      if (marked) await expect.poll(() => hearts.evaluate((element) => element.style.translate)).toBe('');
      else await expect.poll(top).toBe(edited.top);
      await belowBar();
      /* The game shows through the message bar in Edit, and in Play ends above it, so that it covers none of the game's
         own buttons (#4271). Its top and its sides stay. */
      const screen = page.viewportSize()!;
      expect(edited.frame).toEqual({ x: 0, y: 0, ...screen });
      const played = (await frame())!;
      expect(played).toEqual({ ...edited.frame, height: played.height });
      const message = (await page.locator('.edit-workspace > .library-composer').boundingBox())!;
      expect(played.y + played.height).toBeLessThanOrEqual(message.y);
      await button(page, 'Edit').click();
      await expect.poll(frame).toEqual(edited.frame);
      await expect(hearts).toBeVisible();
      await expect.poll(top).toBe(edited.top);
    });
