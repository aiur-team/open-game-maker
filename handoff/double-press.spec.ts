/* Scratch, never committed: does a double press on Roll back (or Publish) also answer the question that it opens? */
import { appendFileSync } from 'node:fs';

import { test, type Page } from '@playwright/test';

import { installAuthRoutes } from '../e2e/fixtures/auth-routes';
import { installGameApi } from '../e2e/support/mock-game-api';

const OUT = process.env.PRESS_OUT!;
const NAME = process.env.PRESS_NAME!;
const release = (seq: number, version: string) => ({
  id: `r${seq}`,
  version,
  seq,
  buildId: `build_${seq}`,
  gameId: 'game',
  snapshotId: `s${seq}`,
  gitTag: `v${version}`,
  kind: 'publish',
  publishedBy: 'u1',
  publishedAt: `2026-12-${10 + seq}T12:00:00Z`,
  changelog: { summary: 'x', items: ['One', 'Two', 'Three', 'Four'].map((text) => ({ kind: 'add', text: `${text} ${version}` })) },
});
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Sent = { rollback: number; publish: number };
async function server(page: Page, delay: number): Promise<Sent> {
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page);
  const sent: Sent = { rollback: 0, publish: 0 };
  const releases = Array.from({ length: 9 }, (_, index) => release(index + 1, `1.${index}.0`));
  const main = { id: 'main', name: 'main', status: 'active', version: '3.0.1', latestBuildId: 'build_10' };
  await page.route('**/api/v1/games/game/releases', (route) => route.fulfill({ json: { releases } }));
  await page.route('**/api/v1/games/game/branches', (route) => route.fulfill({ json: { branches: [main] } }));
  await page.route('**/api/v1/games/game/builds', (route) =>
    route.fulfill({ json: { builds: [{ id: 'build_10', branchId: 'main', status: 'tested', artifact: 'present' }] } }),
  );
  await page.route('**/api/v1/games/game/rollback-preview?*', async (route) => {
    await pause(delay);
    await route.fulfill({ json: { affectedSaves: 0 } });
  });
  await page.route('**/api/v1/games/game/publish-preview?*', async (route) => {
    await pause(delay);
    await route.fulfill({ json: { version: '1.9.0', changelog: { summary: 'New', items: [{ kind: 'add', text: 'A room' }] } } });
  });
  for (const what of ['rollback', 'publish'] as const)
    await page.route(`**/api/v1/games/game/${what}`, async (route) => {
      sent[what] += 1;
      await pause(400);
      await route.fulfill({ status: 500 });
    });
  await page.route('**/api/v1/games/game', (route) =>
    route.fulfill({
      json: {
        id: 'game', ownerId: 'u1', title: 'Goblin Cellar', canEdit: true, canManageRelease: true,
        visibility: 'listed', releaseState: 'released', repoVisibility: 'private',
      },
    }),
  );
  await page.addInitScript(() => {
    const presses: number[] = [];
    Object.assign(window, { presses });
    addEventListener('pointerdown', () => presses.push(performance.now()), { capture: true });
  });
  return sent;
}

type Kind = { what: 'rollback' | 'publish'; card: RegExp; row: RegExp; title: RegExp; green: RegExp };
const kinds: Kind[] = [
  { what: 'rollback', card: /^v1\.4\.0/u, row: /^Roll back to v1\.4\.0/u, title: /^Restore 1\.4\.0/u, green: /^Roll back to 1\.4\.0/u },
  { what: 'publish', card: /^Main$/u, row: /^Publish/u, title: /^Publish/u, green: /^Publish 1\.9\.0/u },
];
const sizes = [
  { width: 390, height: 844, touch: true },
  { width: 320, height: 568, touch: true },
  { width: 844, height: 390, touch: true },
  { width: 1440, height: 900, touch: false },
];

async function versions(page: Page, { card, row }: Kind) {
  await page.goto('/g/game?mode=edit');
  await page.getByRole('button', { name: 'Menu' }).click();
  const menu = page.getByRole('dialog', { name: 'Menu' });
  await menu.getByRole('button', { name: /^Versions/ }).click();
  const list = menu.getByRole('list', { name: 'Versions' });
  await list.getByRole('button', { name: card }).click();
  const button = list.getByRole('button', { name: row });
  await button.scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  return button;
}

const cases = kinds.flatMap((kind) =>
  sizes.flatMap((size) =>
    (['as it stands', 'worst place'] as const).flatMap((place) =>
      (kind.what === 'rollback' ? (['new answer', 'known answer'] as const) : (['new answer'] as const)).map((answer) => ({ kind, size, place, answer, delay: 0 })),
    ),
  ),
);
const slow = { kind: kinds[0]!, size: sizes[0]!, place: 'worst place' as const, answer: 'new answer' as const, delay: 250 };

for (const { kind, size, place, answer, delay } of [...cases, slow]) {
  const { width, height, touch } = size;
  const { what, title, green } = kind;
  test(`${what} ${width}x${height} ${place} ${answer} ${delay}`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL, viewport: { width, height }, hasTouch: touch, isMobile: touch });
    const page = await context.newPage();
    const sent = await server(page, delay);
    let button = await versions(page, kind);
    const natural = (await button.boundingBox())!;
    /* Where the green button will stand. */
    await button.click();
    const question = page.getByRole('dialog', { name: title });
    const yes = question.getByRole('button', { name: green });
    await yes.waitFor();
    await page.waitForTimeout(1000);
    const target = (await yes.boundingBox())!;
    if (place === 'as it stands' && answer === 'new answer')
      await page.screenshot({ path: `/home/user/wt/out/rollback-once/shots/${NAME}-${what}-${width}.png` });
    await question.getByRole('button', { name: 'Cancel' }).click();
    await question.waitFor({ state: 'detached' });
    /* Loaded again, the app has to ask for the preview again. */
    if (answer === 'new answer') button = await versions(page, kind);
    if (place === 'worst place') {
      await button.evaluate((element, y) => {
        let box = element.parentElement;
        while (box && box.scrollHeight <= box.clientHeight + 1) box = box.parentElement;
        const now = element.getBoundingClientRect();
        box?.scrollBy(0, now.top + now.height / 2 - y);
      }, target.y + target.height / 2);
      await page.waitForTimeout(300);
    }
    const at = (await button.boundingBox())!;
    const left = Math.max(at.x, target.x) + 4;
    const right = Math.min(at.x + at.width, target.x + target.width) - 4;
    const top = Math.max(at.y, target.y) + 2;
    const bottom = Math.min(at.y + at.height, target.y + target.height) - 2;
    const x = place === 'worst place' && left < right ? (left + right) / 2 : at.x + at.width / 2;
    const y = place === 'worst place' && top < bottom ? (top + bottom) / 2 : at.y + at.height / 2;
    const hits = await page.evaluate(([px, py]) => document.elementFromPoint(px!, py!)?.closest('button')?.textContent ?? 'nothing', [x, y]);
    await page.evaluate(() => ((window as unknown as { presses: number[] }).presses.length = 0));
    const press = () => (touch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
    await press();
    await page.waitForTimeout(90);
    await press();
    await page.waitForTimeout(1000);
    const [first, second] = await page.evaluate(() => (window as unknown as { presses: number[] }).presses);
    appendFileSync(
      OUT,
      `${NAME.padEnd(6)} ${what.padEnd(8)} ${`${width}x${height}`.padEnd(8)} ${place.padEnd(12)} ${(delay ? `answer after ${delay} ms` : answer).padEnd(19)} row ${Math.round(at.x)}-${Math.round(at.x + at.width)} x ${Math.round(at.y)}-${Math.round(at.y + at.height)} (first at ${Math.round(natural.y)}), green ${Math.round(target.x)}-${Math.round(target.x + target.width)} x ${Math.round(target.y)}-${Math.round(target.y + target.height)}, pressed "${hits}" twice, ${Math.round((second ?? 0) - (first ?? 0))} ms apart: sent ${sent[what]}\n`,
    );
    await context.close();
  });
}

for (const { width, height, touch } of [sizes[0]!, sizes[3]!])
  test(`the green button twice ${width}x${height}`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL, viewport: { width, height }, hasTouch: touch, isMobile: touch });
    const page = await context.newPage();
    const sent = await server(page, 0);
    await (await versions(page, kinds[0]!)).click();
    const yes = page.getByRole('dialog', { name: kinds[0]!.title }).getByRole('button', { name: kinds[0]!.green });
    await yes.waitFor();
    await page.waitForTimeout(1000);
    const box = (await yes.boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    const press = () => (touch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
    await press();
    await page.waitForTimeout(60);
    await press();
    await page.waitForTimeout(300);
    appendFileSync(OUT, `${NAME.padEnd(6)} the green button itself pressed twice ${width}x${height}: sent ${sent.rollback}\n`);
    await context.close();
  });
