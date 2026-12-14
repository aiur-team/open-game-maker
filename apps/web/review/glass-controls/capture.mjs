import { chromium } from 'playwright';
import { strict as assert } from 'node:assert';
const browser = await chromium.launch({
  headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true });
for (const theme of ['dark', 'light']) {
  await page.goto(`http://127.0.0.1:43179/review/glass-controls/?theme=${theme}`);
  const shadow = await page
    .locator('.glass-control')
    .first()
    .evaluate((el) => getComputedStyle(el).boxShadow);
  assert.notEqual(shadow, 'none', `${theme} controls must retain their material highlights`);
  await page.screenshot({ path: `${process.env.TMPDIR}/glass-${theme}.png` });
}
await browser.close();
