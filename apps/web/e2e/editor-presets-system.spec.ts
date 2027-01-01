import { expect, type Page } from '@playwright/test';

import { forwardSystemApi, signIn, test, type System } from './support/auth-system';
import { bridgeOrigin, bridgeState } from './support/visibility';

/* Issue 4442, with the real server and the starter game: a mix that one maker keeps on a phone is there for another
   maker on a computer. editor-presets.spec.ts has every size, with a server that is a list. */
test.use({ hasTouch: true, serviceWorkers: 'block' });

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const lit = (page: Page) => page.getByRole('group', { name: 'Presets' }).getByRole('button', { pressed: true });
const slider = (page: Page, name: string) => page.getByRole('slider', { name, exact: true });
async function expectMix(page: Page, speed: string, jump: string) {
  await expect(slider(page, 'Speed')).toHaveValue(speed);
  await expect(slider(page, 'Jump height')).toHaveValue(jump);
}

async function openEditor(page: Page, game: Awaited<ReturnType<System['seedEditor']>>) {
  await page.route(
    (url) => url.origin === bridgeOrigin,
    async (route) => {
      const { pathname, search } = new URL(route.request().url());
      const target = new URL(pathname + search, game.origin).href;
      await route.fulfill({ response: await route.fetch({ url: target, maxRedirects: 0 }) });
    },
  );
  await page.goto(`/g/${game.gameId}?mode=edit&test`, { waitUntil: 'domcontentloaded' });
  await expect.poll(() => bridgeState(page), { timeout: 120_000 }).toBe('ready');
}
const feel = (page: Page) =>
  page.getByRole('navigation', { name: 'Categories' }).getByRole('button', { name: 'Feel', exact: true });
const play = (page: Page) =>
  page.getByRole('group', { name: 'Mode' }).getByRole('button', { name: 'Play', exact: true });

test('a preset kept on a phone is one step, and one Undo, for another maker on a computer', async ({
  page,
  system,
  browser,
  baseURL,
}, info) => {
  test.skip(info.project.name !== 'phone', 'it opens the computer itself');
  test.setTimeout(300_000);
  await signIn(page, system);
  system.seedChat();
  const game = await system.seedEditor();
  system.deps.sqlite
    .prepare(
      "INSERT INTO game_access (game_id, email, access, updated_by, updated_at) VALUES (?, 'peer@example.test', 'edit', 'system-test', '2026-12-09T00:00:00.000Z')",
    )
    .run(game.gameId);

  await openEditor(page, game);
  await feel(page).tap();
  await expectMix(page, '4', '5');
  await slider(page, 'Speed').fill('7');
  await slider(page, 'Jump height').fill('8');
  await expect.poll(() => system.editorTransactions().length, { timeout: 30_000 }).toBe(2);
  await button(page, 'Keep these values as a preset').tap();
  await page.getByRole('textbox', { name: 'Preset name' }).fill('Moon');
  await page.keyboard.press('Enter');
  await expect(lit(page)).toHaveText('Moon');
  await page.screenshot({ path: info.outputPath('phone.png') });
  /* A preset is not part of the design: keeping it makes no revision. */
  expect(system.editorTransactions()).toHaveLength(2);
  await button(page, 'Undo').tap();
  await button(page, 'Undo').tap();
  await expectMix(page, '4', '5');
  await expect.poll(() => system.editorTransactions().length, { timeout: 30_000 }).toBe(4);

  const context = await browser.newContext({
    ...{ baseURL, viewport: { width: 1440, height: 900 }, hasTouch: true, serviceWorkers: 'block' },
  });
  try {
    const other = await context.newPage();
    await forwardSystemApi(other, baseURL!, system);
    await signIn(other, system, 'peer@example.test', 'Kit');
    await openEditor(other, game);
    /* One maker changes a game at a time. The other waits, and needs no reload once the first has left. */
    await expect(other.getByText('Read only', { exact: true })).toBeAttached();
    await expect(feel(other)).toHaveCount(0);
    await play(page).tap();
    await play(page).tap();
    await expect(play(page)).toHaveCount(0);
    await feel(other).click({ timeout: 60_000 });
    await expectMix(other, '4', '5');
    await button(other, 'Moon').click();
    await expectMix(other, '7', '8');
    await expect(lit(other)).toHaveText('Moon');
    await other.screenshot({ path: info.outputPath('computer.png') });
    await expect.poll(() => system.editorTransactions().length, { timeout: 30_000 }).toBe(5);
    expect(system.editorTransactions().at(-1)!.commands).toMatchObject([
      { op: 'set', control: 'player.speed', value: 7 },
      { op: 'set', control: 'player.jump', value: 8 },
    ]);
    await button(other, 'Undo').click();
    await expectMix(other, '4', '5');
    await expect(lit(other)).toHaveCount(0);
  } finally {
    await context.close();
  }
});
