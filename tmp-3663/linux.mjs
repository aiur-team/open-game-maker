import { readFileSync } from 'node:fs';
import { webkit } from 'playwright';
async function run(id, query = '', env = {}) {
  const browser = await webkit.launch({ headless: true, env: { ...process.env, ...env } });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.goto(`http://127.0.0.1:3663/?id=${id}${query}`);
  await page.waitForFunction(() => /^(OK|FAULT|LOST)/.test(document.title), null, { timeout: 60_000 });
  await page.waitForTimeout(300);
  await page.screenshot({ path: `results/${id}.png` });
  const result = JSON.parse(readFileSync(`results/${id}.done.json`, 'utf8'));
  console.log(id, browser.version(), result.verdict, 'unit', result.last.unit);
  await browser.close();
  return result.verdict;
}
const faults = [];
for (const n of [1, 2, 3]) faults.push(await run(`linux-webkit-${n}`));
const controls = [
  await run('linux-webkit-noblur', '&blur=0'),
  await run('linux-webkit-cpu', '', { WEBKIT_SKIA_ENABLE_CPU_RENDERING: '1' }),
];
if (faults.some((v) => v !== 'FAULT') || controls.some((v) => v !== 'OK')) {
  console.log('::error::The page does not separate the fault from the controls', faults, controls);
  process.exitCode = 1;
}
