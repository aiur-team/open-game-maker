// Verify the click-through prototype on a local render: every hotspot resolves, every screen has a way out,
// every screen is reachable from the entry, and a real click path navigates.
// Usage: serve docs/design/ux-canvas on 127.0.0.1, then
//   node docs/design/ux-canvas/tools/verify-proto.mjs http://127.0.0.1:<port> docs/design/ux-canvas/project <shots-dir>
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { readCanvas } from './canvas-registry.mjs';
// Playwright from this checkout, else the host's ogm-stack copy.
const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  const host = createRequire(process.env.HOME + '/ogm-stack/package.json');
  ({ chromium } = host(host.resolve('playwright', { paths: [process.env.HOME + '/ogm-stack/node_modules/.pnpm/playwright@1.64.1/node_modules'] })));
}

const [base, proj, shots] = process.argv.slice(2);
const P = JSON.parse(fs.readFileSync(proj + '/prototype-links.json', 'utf8'));
const exists = (b) => fs.existsSync(`${proj}/${b}.dc.html`);
const redirect = (b) => P.redirects[b] || P.redirects[b + '.html'] || b;
const canvas = readCanvas(proj);
const size = (b) => canvas.boards[b + '.dc.html'] || { w: 390, h: 844 };

const angle = process.env.GM_VERIFY_SOFTWARE_GL === '1' ? 'swiftshader' : 'gl-egl';
const browser = await chromium.launch({ args: [`--use-angle=${angle}`, '--enable-gpu', '--ignore-gpu-blocklist'] });
const problems = [];
const edges = {};
const flow = new Set(P.screens.map((s) => s.board));
for (const s of P.screens) for (const v of Object.values(s.variants || {})) flow.add(v);

async function open(page, b) {
  const { w, h } = size(b);
  await page.setViewportSize({ width: Math.min(w, 1600), height: Math.min(h, 2000) });
  await page.goto(`${base}/project/${b}.dc.html`, { waitUntil: 'load' });
  await page.waitForTimeout(500);
}

const page = await browser.newPage({ deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (message) => {
  if (message.type() === 'error' && /^dc (script|render|ref)\b/.test(message.text())) errors.push(message.text());
});
for (const b of flow) {
  if (!exists(b)) { problems.push(`missing board ${b}`); continue; }
  errors.length = 0;
  await open(page, b);
  const out = new Set();
  // native links
  const hrefs = await page.$$eval('a[href]', (as) => as.map((a) => a.getAttribute('href')));
  for (const h of hrefs) {
    const m = /([A-Za-z0-9_.-]+?)(?:\.dc)?\.html/.exec(h || '');
    if (m && !h.startsWith('http')) out.add(redirect(m[1]));
  }
  const calls = await page.$$eval('[onclick]', (els) => els.map((e) => e.getAttribute('onclick')));
  for (const c of calls) { const m = /location\.href\s*=\s*'([^']+?)(?:\.dc)?\.html'/.exec(c || ''); if (m) out.add(redirect(m[1])); }
  const menuBoard = /<script\b[^>]*\bdata-menu-preview\b/.test(fs.readFileSync(`${proj}/${b}.dc.html`, 'utf8'));
  if (menuBoard) {
    const more = page.locator('button[aria-label="More"]').first();
    if (await more.count()) {
      await more.click();
      const menuHrefs = await page.$$eval('.canvas-menu-more a[href]', (as) => as.map((a) => a.getAttribute('href')));
      for (const h of menuHrefs) {
        const m = /([A-Za-z0-9_.-]+?)(?:\.dc)?\.html/.exec(h || '');
        if (m && !h.startsWith('http')) out.add(redirect(m[1]));
      }
    }
  }
  const screen = P.screens.find((s) => s.board === b || Object.values(s.variants || {}).includes(b));
  const inherited = !P.links[b] && screen?.board !== b;
  for (const h of P.links[b] || P.links[screen?.board] || []) {
    if (!exists(redirect(h.to))) problems.push(`${b}: target ${h.to} missing`);
    if (h.area) { out.add(redirect(h.to)); continue; }
    const n = await page.$$eval(h.sel, (els, h) => els.filter((el) => {
      const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
      return (h.text == null || t === h.text) && (h.textStart == null || t.startsWith(h.textStart));
    }).length, h).catch(() => -1);
    const requiredMenuLink = menuBoard && ['Controls', 'Saves'].includes(h.text);
    if (n <= 0 && (!inherited || requiredMenuLink)) problems.push(`${b}: hotspot ${h.sel} ${h.text || h.textStart || ''} matches nothing`);
    if (n <= 0 || h.dismiss) continue;
    out.add(redirect(h.to));
    if (h.player) out.add(redirect(h.player));
  }
  for (const o of out) if (!exists(o)) problems.push(`${b}: link to missing ${o}`);
  out.delete(b);
  edges[b] = [...out];
  if (!out.size) problems.push(`dead end: ${b}`);
  if (errors.length) problems.push(`${b}: page errors ${errors.slice(0, 2).join(' | ')}`);
}

// reachability from the entry (variants count as reached through the size switch)
const seen = new Set([P.entry]);
const q = [P.entry];
while (q.length) {
  const b = q.shift();
  const s = P.screens.find((x) => x.board === b);
  const next = [...(edges[b] || []), ...Object.values(s?.variants || {})];
  for (const n of next) if (!seen.has(n)) { seen.add(n); q.push(n); }
}
const unreached = P.screens.map((s) => s.board).filter((b) => !seen.has(b));

// real click path
const path = [
  ['Main', 'a:has-text("Start")', 'SignIn'],
  ['SignIn', 'button:has-text("Send sign-in link")', 'Games'],
  ['Games', 'button.art >> nth=0', 'GamesOpen'],
  ['GamesOpen', '[aria-label^="Edit"] >> nth=0', 'V2BlobsSound'],
  ['PauseMenu', 'button[aria-label="Edit"]', 'V2CellarArena'],
  ['V2CellarArena', 'button[aria-label="Goblin Brute"]', 'V2PlaceDrag'],
  ['V2PlaceDrag', 'button[aria-label="Goblin Brute"]', 'V2PlaceDrop'],
  ['V2PlaceDrop', '[aria-label^="Menu"]', 'EditMenu'],
  ['EditMenu', 'button:has-text("Activity")', 'Activity'],
  ['PlayView', '[aria-label="Pause and menu"]', 'PauseMenu'],
  ['PauseMenu', '[aria-label="Report a bug"]', 'BugReport'],
  ['ProdSettings', 'a[aria-label="Resources"]', 'Resources'],
  ['GamesOpen', '[aria-label="Blobs VS Blocks settings"] >> nth=0', 'GameSettings'],
  ['GameSettings', 'a[aria-label="Close"]', 'Games'],
  ['GameSettings', 'a:has-text("Assets")', 'ABAllowlist'],
  ['GameSettings', 'a:has-text("Forks")', 'ForksTree'],
  ['GameSettings', 'a:has-text("Access")', 'AccessEntry'],
  ['AccessEntry', 'a[aria-label="Close"]', 'GameSettings'],
  ['ForksTree', 'a[aria-label="Night Mode fork"]', 'Forks'],
  ['NgPlayers', '[aria-label="Next"]', 'ProdNgAdjust'],
  ['ProdNgAdjust', 'a[aria-label="Next"]', 'NgSummary'],
  ['ProdSettingsCredits', 'a[aria-label="Back"][data-proto-chrome]', 'ProdSettings'],
  ['Games', 'nav[aria-label="Screen size"] a[aria-label="Phone landscape"]', 'GamesLandscape'],
  ['Join', 'nav[aria-label="Screen size"] a[aria-label="Every screen"]', 'Screens'],
  ['Screens', 'a:has-text("Score claim by QR")', 'ScoreClaim'],
  ['NgFonts', '[aria-label="Next"]', 'NgSoundA'],
  ['NgSoundA', '[aria-label="Next"]', 'NgLogo'],
  ['EditMenu', '[aria-label="More"]', null],
];
for (const [from, sel, to] of path) {
  await open(page, from);
  try {
    if (sel.startsWith('nav[aria-label="Screen size"]')) await page.click('[aria-label="Screens and sizes"]');
    await Promise.all([to ? page.waitForURL(new RegExp(`/${to}\\.dc\\.html`), { timeout: 4000 }) : null, page.click(sel, { timeout: 3000 })]);
    if (!to) {
      await page.waitForTimeout(300);
      await Promise.all([page.waitForURL(/ABCatalogue\.dc\.html/, { timeout: 4000 }), page.click('a:has-text("Catalogue")')]);
    }
  } catch (e) {
    problems.push(`click ${from} ${sel} → ${to || 'Catalogue'}: ${e.message.split('\n')[0]}`);
  }
}

fs.mkdirSync(shots, { recursive: true });
for (const b of ['Screens', 'Main', 'Games', 'GamesOpen', 'NgGenre', 'PlayView', 'PauseMenu', 'V2CellarArena', 'Activity', 'ProdSettings', 'GameSettings', 'ForksTree', 'ProdNgAdjust', 'Versions', 'GamesLandscape']) {
  await open(page, b);
  await page.screenshot({ path: `${shots}/${b}.png` });
}
await browser.close();
fs.writeFileSync(shots + '/edges.json', JSON.stringify(edges, null, 1));
console.log(`screens ${P.screens.length}, boards checked ${flow.size}, reached ${P.screens.length - unreached.length}`);
console.log('unreached:', unreached.join(', ') || 'none');
console.log(problems.length ? problems.join('\n') : 'no problems');
if (problems.length) process.exitCode = 1;
