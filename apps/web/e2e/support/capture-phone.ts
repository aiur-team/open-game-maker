import { expect, type Page, type TestInfo } from '@playwright/test';
import { Buffer } from 'node:buffer';
import { writeFile } from 'node:fs/promises';

/** Attaches a phone-project screenshot taken from the compositor surface. */
export async function capturePhone(page: Page, testInfo: TestInfo, name: string) {
  if (testInfo.project.name !== 'phone') return;
  await page.waitForTimeout(200);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const path = testInfo.outputPath(`${name}.png`);
  const session = await page.context().newCDPSession(page);
  try {
    const { data } = await session.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    await writeFile(path, Buffer.from(data, 'base64'));
  } finally {
    await session.detach();
  }
  await testInfo.attach(name, { path, contentType: 'image/png' });
}

/** A small library opens its first game. Sideways it fills the screen, as on its board; its X leads to the menu. */
async function closeSidewaysGame(page: Page) {
  if (page.viewportSize()!.height < 600) await page.getByRole('button', { name: 'Close game' }).click();
}

/** The games page of a small library, with its menu button in reach at every size. */
export async function openGamesPage(page: Page, path = '/all') {
  await page.goto(path);
  await closeSidewaysGame(page);
}

/** Opens the menu of a small library's games page. */
export async function openGamesMenu(page: Page) {
  await closeSidewaysGame(page);
  await page.getByRole('button', { name: 'Menu', exact: true }).tap();
  await expect(page.getByRole('dialog', { name: 'Menu' })).toBeVisible();
}
