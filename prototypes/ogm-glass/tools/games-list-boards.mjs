// Write static artboards of GamesList.html's review states (core #1639) for the canvas, which runs no page script
// (core #1663): the page is rendered at each state's size and its DOM saved without the generator script.
// usage: node tools/games-list-boards.mjs <http base of the repo root, e.g. http://127.0.0.1:8000> prototypes/ogm-glass
// Resolves `playwright` from the repo's node_modules; set PLAYWRIGHT to the module's index.mjs to use another copy.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [base, out] = process.argv.slice(2);
const { chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright');
const STATES = [
  ['GamesListOpen', 'Games list: one per row, a game opened', 390, 844, 'n=3&sel=0'],
  ['GamesListClosed', 'Games list: one per row, closed', 390, 844, 'n=3&sel=none'],
  ['GamesListLandscape', 'Games list: phone landscape, a game opened', 844, 390, 'n=3&sel=0'],
  ['GamesListTablet', 'Games list: tablet landscape, a game opened', 1180, 820, 'n=3&sel=0'],
];
const browser = await chromium.launch();
for (const [name, title, width, height, query] of STATES) {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.goto(`${base}/prototypes/ogm-glass/GamesList.html?${query}`, { waitUntil: 'networkidle' });
  const html = await page.evaluate((t) => {
    document.querySelectorAll('script:not([src])').forEach((s) => s.remove());
    /* the X closes back to the list: point it at the closed board instead of the query state */
    document.querySelectorAll('a[href^="?"]').forEach((a) => a.setAttribute('href', 'GamesListClosed.html'));
    document.title = t;
    return '<!doctype html>\n' + document.documentElement.outerHTML + '\n';
  }, title);
  writeFileSync(join(out, `${name}.html`), html);
  await page.close();
}
await browser.close();
console.log(STATES.length, 'games list boards');
