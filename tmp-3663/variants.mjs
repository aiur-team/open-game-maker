import { webkit } from 'playwright';
const [name, path] = process.argv.slice(2);
for (const n of [1, 2, 3]) {
  const browser = await webkit.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.goto(`http://127.0.0.1:3663/${path}${path.includes('?') ? '&' : '?'}hold=1000&id=v-${name}-${n}`);
  await page.waitForFunction(() => /^(OK|FAULT|LOST)/.test(document.title), null, { timeout: 40_000 });
  await page.waitForTimeout(200);
  await page.screenshot({ path: `results/v-${name}-${n}.png` });
  console.log(name, n, await page.title());
  await browser.close();
}
