import type { Page, TestInfo } from '@playwright/test';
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
