import { readFileSync } from 'node:fs';
import { webkit } from 'playwright';
const [name, query, env] = process.argv.slice(2);
for (const n of [1, 2, 3]) {
  const id = `linux-${name}-${n}`;
  const browser = await webkit.launch({ headless: true, env: { ...process.env, ...(env ? { [env]: '1' } : {}) } });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.goto(`http://127.0.0.1:3663/?id=${id}&unit=set&hold=2000&${query}`);
  await page.waitForFunction(() => /^(OK|FAULT|LOST)/.test(document.title), null, { timeout: 40_000 });
  await page.waitForTimeout(300);
  await page.screenshot({ path: `results/${id}.png` });
  console.log(id, browser.version(), JSON.parse(readFileSync(`results/${id}.done.json`, 'utf8')).verdict);
  await browser.close();
}
