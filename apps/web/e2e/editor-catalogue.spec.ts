import { expect, test } from '@playwright/test';

import { arenaGame, cell, creator, middle, openArena, openCatalogue, pointAt, tool } from './support/editor-arena';
import { closesChat, openConversation } from './support/editor-shell';

/* The catalogue beside the running game: from the left bar, into the room, and gone once it is closed (#5151). */

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
// Each test loads the shell and an SDK game.
test.describe.configure({ timeout: 90_000 });

const sizes = {
  desktop: [
    { width: 1440, height: 900 },
    { width: 844, height: 390 },
  ],
  phone: [{ width: 390, height: 844 }],
};
for (const [name, viewports] of Object.entries(sizes))
  for (const viewport of viewports)
    test(`a piece goes from the catalogue into the room at ${viewport.width}x${viewport.height}`, async ({
      page,
    }, info) => {
      test.skip(info.project.name !== name, 'a mouse on wide screens, a finger on the upright one');
      await page.setViewportSize(viewport);
      const upright = name === 'phone';
      const shot = (state: string) =>
        page.screenshot({ path: info.outputPath(`${state}-${viewport.width}x${viewport.height}.png`) });
      await openArena(page);
      await openCatalogue(page);
      const catalogue = page.locator('.editor-asset-browser');
      const orc = catalogue.locator('.asset-browser-asset', { hasText: 'Orc' });
      await orc.scrollIntoViewIfNeeded();
      await expect(orc).toBeInViewport();
      if (!upright) {
        /* In the right panel's place: the tools, the room and the message stay in reach. */
        await tool(page, 'Hand').click({ trial: true });
        await page.locator('#edit-chat aiur-composer').click({ trial: true });
      }
      await shot('open');

      const hand = await creator(page, upright);
      const spot = await cell(page, 3, 4);
      await hand.down(await middle(orc));
      if (upright) await expect(page.locator('.ev .overlay .held')).toBeVisible();
      await hand.move(pointAt(spot, upright));
      await expect(page.locator('.ev-canvas .gst')).toBeVisible();
      await shot('carried');
      await hand.up();
      await expect
        .poll(async () => (await arenaGame(page)).arena)
        .toMatchObject([{ enemy: 'monsters', asset: 't1:example-pack/orc@1', position: [3, 0, 4] }]);
      /* An upright phone has no room for both. */
      await expect(catalogue).toHaveCount(upright ? 0 : 1);
      await shot('placed');
      /* Closed it is gone, and so are the cards of the category. */
      if (!upright) await page.getByRole('button', { name: 'Close the catalogue' }).click();
      const collapse = page.getByRole('button', { name: /^(?:Collapse the panel|Close properties)$/u });
      while (await collapse.first().isVisible()) await collapse.first().click();
      await expect(page.locator('[data-editor-nav="bottom"], [data-editor-nav="right"]')).toHaveCount(0);
      await page.getByRole('button', { name: 'Undo', exact: true }).click();
      await expect.poll(async () => (await arenaGame(page)).arena).toEqual([]);
      await shot('closed');
    });

test('a piece the build has no model for is refused, with the reason', async ({ page }, info) => {
  const upright = info.project.name === 'phone';
  await openArena(page);
  await openCatalogue(page);
  const ogre = page.locator('.editor-asset-browser .asset-browser-asset', { hasText: 'Ogre' });
  await ogre.scrollIntoViewIfNeeded();
  const hand = await creator(page, upright);
  await hand.down(await middle(ogre));
  if (upright) await expect(page.locator('.ev .overlay .held')).toBeVisible();
  await hand.move(pointAt(await cell(page, 3, 4), upright));
  await hand.up();
  await expect(page.locator('.ogm-glass-toast')).toHaveText('This build has no model for it.');
  expect((await arenaGame(page)).arena ?? []).toEqual([]);
  /* The arena takes the piece before its game answers, so on an upright phone the catalogue is closed by then. */
  await expect(page.locator('.editor-asset-browser')).toHaveCount(upright ? 0 : 1);
});

for (const width of [1100, 1440])
  test(`beside the open chat it lies along the bottom left at ${width}px`, async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'a phone has the chat over the whole page');
    await page.setViewportSize({ width, height: 900 });
    await openArena(page);
    await openConversation(page);
    const box = async (selector: string) => (await page.locator(selector).boundingBox())!;
    await expect(page.getByRole('button', { name: closesChat })).toBeVisible();
    await openCatalogue(page);
    const orc = page.locator('.editor-asset-browser .asset-browser-asset', { hasText: 'Orc' });
    await orc.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath(`chat-${width}x900.png`) });
    const [sheet, chat, tools] = [await box('.editor-asset-browser'), await box('#edit-chat'), await box('.ev .tools')];
    expect(sheet.x + sheet.width).toBeLessThanOrEqual(chat.x);
    expect(sheet.x).toBeGreaterThanOrEqual(tools.x + tools.width);
    expect(sheet.width).toBeGreaterThan(sheet.height);
    /* The game goes on behind it, up to the chat. */
    const game = await box('.game-stage');
    expect(Math.abs(game.x + game.width - sheet.x - sheet.width)).toBeLessThanOrEqual(1);
    await expect(page.locator('[data-editor-nav="right"]')).toBeHidden();

    const hand = await creator(page, false);
    await hand.down(await middle(orc));
    await hand.move(await cell(page, 3, 4));
    await hand.up();
    await expect.poll(async () => (await arenaGame(page)).arena).toHaveLength(1);
    await page.getByRole('button', { name: 'Close the catalogue' }).click();
    await expect(page.locator('.editor-asset-browser')).toHaveCount(0);
  });
