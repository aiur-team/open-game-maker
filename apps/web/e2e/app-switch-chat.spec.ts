import { fileURLToPath } from 'node:url';

import { expect, test, type Locator, type Page } from '@playwright/test';
import { build } from 'esbuild';

import { installAuthRoutes } from './fixtures/auth-routes';
import { artifactShot } from './support/artifact-shot';
import { installGameApi } from './support/mock-game-api';
import { bridgeState, setHidden } from './support/visibility';

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
test.describe.configure({ timeout: 180_000 });

let bundle: Buffer;

test.beforeAll(async () => {
  const result = await build({
    entryPoints: [fileURLToPath(new URL('./fixtures/solo-sdk-game.ts', import.meta.url))],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    define: { __GM_BUILD__: '"test"' },
    write: false,
  });
  bundle = Buffer.from(result.outputFiles[0]!.contents);
});

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'desktop', 'the chat is full screen only on a phone');
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page);
  await page.route('**/api/v1/artifacts/bytes/game/**/index.html*', (route) =>
    route.fulfill({
      contentType: 'application/octet-stream',
      headers: { 'x-ogm-asset-content-type': 'text/html', 'x-ogm-transformed-integrity': 'identity' },
      body: '<html><body><script type="module" src="./solo-sdk-game.js"></script></body></html>',
    }),
  );
  await page.route('**/api/v1/artifacts/bytes/game/**/solo-sdk-game.js', (route) =>
    route.fulfill({
      contentType: 'application/octet-stream',
      headers: { 'x-ogm-asset-content-type': 'text/javascript', 'x-ogm-transformed-integrity': 'identity' },
      body: bundle,
    }),
  );
});

test('the change chat keeps its top bar tappable after switching apps and after a page restore', async ({
  page,
}, testInfo) => {
  await page.goto('/g/game?test');
  await expect.poll(() => bridgeState(page), { timeout: 60_000 }).toBe('ready');
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('dialog', { name: 'Paused' }).getByRole('button', { name: 'Edit', exact: true }).click();

  await applyIOSTouchStyles(page);
  const root = page.locator('html');
  const body = page.locator('body');
  const editorOverflow = await root.evaluate((element) => getComputedStyle(element).overflow);
  const editorPosition = await body.evaluate((element) => getComputedStyle(element).position);
  expect(editorPosition).not.toBe('fixed');

  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('dialog', { name: 'Menu' }).getByRole('button', { name: 'Ask for a change' }).first().click();
  const header = page.locator('.build-chat-dock .ticket-chat-header');
  const back = header.getByRole('button', { name: 'Back' });
  const title = header.getByRole('heading');
  const menu = page.getByRole('button', { name: 'Menu', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Menu' });
  await expect(back).toBeVisible();
  await expectChatScrollIsolation(page);

  const switches: [string, () => Promise<void>][] = [
    [
      'app switch',
      async () => {
        await setHidden(page, true);
        await setHidden(page, false);
      },
    ],
    [
      'persisted page events',
      async () => {
        // Playwright disables the back/forward cache. Exercise the events a cached page receives on iOS.
        await setHidden(page, true);
        await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
        await setHidden(page, false);
        await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
      },
    ],
  ];
  for (const [name, leaveAndReturn] of switches) {
    await leaveAndReturn();
    await expectChatScrollIsolation(page);
    await expect.poll(() => topmostAt(back), { message: `${name}: Back` }).toBe('itself');
    await expect(title, `${name}: title`).toBeVisible();
    await expect(title, `${name}: title passes taps through`).toHaveCSS('pointer-events', 'none');
    await expect.poll(() => topmostAt(title, true), { message: `${name}: title layer` }).toBe('itself');
    await expect.poll(() => topmostAt(menu), { message: `${name}: Menu` }).toBe('itself');
    await artifactShot(page, { path: testInfo.outputPath(`${name}.png`) });
    await menu.tap();
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Close menu' }).tap();
    await expect(dialog).toBeHidden();
  }

  await page.setViewportSize({ width: 844, height: 390 });
  await expectChatScrollIsolation(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(back).toBeVisible();
  await expect(body).not.toHaveCSS('position', 'fixed');
  await page.setViewportSize({ width: 390, height: 844 });

  await back.tap();
  await expect(back).toBeHidden();
  await expect(root).toHaveCSS('overflow', editorOverflow);
  await expect(body).toHaveCSS('position', editorPosition);
});

test('play in a Safari tab keeps its Menu tappable after switching apps and after a page restore', async ({
  page,
}, testInfo) => {
  // Kevin 12-18: Blobs play in a Safari tab, not a Home Screen app, came back with the top HUD and Menu blurred.
  await page.goto('/g/game?test');
  await expect.poll(() => bridgeState(page), { timeout: 60_000 }).toBe('ready');
  await expect(page.getByRole('progressbar', { name: 'Loading' })).toBeHidden();
  await applyIOSTouchStyles(page);
  await expectPlayScrollIsolation(page);
  const menu = page.getByRole('button', { name: 'Menu', exact: true });
  const paused = page.getByRole('dialog', { name: 'Paused' });

  for (const [name, persisted] of [
    ['app switch', false],
    ['persisted page events', true],
  ] as const) {
    await setHidden(page, true);
    if (persisted) {
      await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
    }
    await setHidden(page, false);
    if (persisted) {
      await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
    }
    // Leaving mid-game pauses it; Resume returns to play with only the host's orb at the top.
    await expect(paused, `${name}: paused`).toBeVisible();
    await paused.getByRole('button', { name: 'Resume' }).tap();
    await expect(paused).toBeHidden();
    await expectPlayScrollIsolation(page);
    await expect.poll(() => topmostAt(menu), { message: `${name}: Menu` }).toBe('itself');
    await artifactShot(page, { path: testInfo.outputPath(`play ${name}.png`) });
    await menu.tap();
    await expect(paused).toBeVisible();
    await paused.getByRole('button', { name: 'Resume' }).tap();
    await expect(paused).toBeHidden();
  }
});

test('a missing agent proof keeps the private chat draft in place and sends it after email confirmation', async ({
  page,
}, testInfo) => {
  // This browser route is selected at build time. Run with the private conversation enabled, as on the preview.
  // eslint-disable-next-line no-restricted-properties
  test.skip(process.env.VITE_PRIVATE_GAME_CONVERSATION !== '1', 'requires the private game conversation build');
  const draft = 'Hi, this is a test message';
  const reply = 'Hi! I got your message.';
  const posts: Array<{ requestId: string; message: string }> = [];
  let confirmed = false;
  let stored: Record<string, unknown> | undefined;
  const user = { id: 'u1', email: 'kim@example.com', name: 'Kim' };
  await page.route('**/auth/get-session*', (route) =>
    route.fulfill({
      json: {
        user,
        session: {
          id: 's1',
          userId: user.id,
          expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        },
      },
    }),
  );
  await page.route('**/auth/sign-in/email-otp', async (route) => {
    expect(route.request().postDataJSON()).toMatchObject({ email: user.email, otp: '123456' });
    expect(await route.request().headerValue('x-ogm-expected-user-id')).toBe(user.id);
    confirmed = true;
    return route.fulfill({ json: { user, confirmed: true } });
  });
  await page.route('**/api/v1/games/game/conversation/messages*', async (route) => {
    const headers = { 'x-ogm-user-id': 'u1' };
    if (route.request().method() === 'GET') {
      return route.fulfill({ headers, json: { messages: stored ? [stored] : [], nextAfter: stored ? 1 : 0 } });
    }
    const body = route.request().postDataJSON() as (typeof posts)[number];
    posts.push(body);
    if (!confirmed) return route.fulfill({ status: 401, headers, json: { error: 'fresh_sign_in_required' } });
    const at = new Date().toISOString();
    stored = {
      ...body,
      id: 'turn_1',
      seq: 1,
      sentAt: at,
      reply,
      repliedAt: at,
      proposal: null,
      jobId: null,
      admissionError: null,
      stopJobId: null,
      attachments: [],
    };
    return route.fulfill({ headers, json: stored });
  });
  await page.goto('/g/game?mode=edit&test', { waitUntil: 'domcontentloaded' });
  await expect.poll(() => bridgeState(page), { timeout: 60_000 }).toBe('ready');
  const thread = page.locator('#edit-chat');
  if (!(await thread.isVisible())) await page.getByRole('button', { name: 'Chat', exact: true }).tap();
  // The input stays mounted but is inert while confirmation owns the focus.
  const typed = thread.locator('aiur-composer textarea');
  const url = page.url();
  await typed.fill(draft);
  const originalComposer = await typed.elementHandle();
  await thread.locator('aiur-composer').getByRole('button', { name: 'Send', exact: true }).tap();
  await expect(thread.getByRole('heading', { name: 'Confirm your sign-in' })).toBeVisible();
  await expect(typed).toHaveValue(draft);
  await expect(page).toHaveURL(url);
  await artifactShot(page, { path: testInfo.outputPath('confirmation.png'), scale: 'css' });
  await thread.getByRole('button', { name: 'Send sign-in code' }).tap();
  await thread.getByLabel('Enter code').fill('123456');
  await artifactShot(page, { path: testInfo.outputPath('code.png'), scale: 'css' });
  await thread.getByRole('button', { name: 'Confirm and send' }).tap();
  await expect(thread.getByRole('log').getByText(reply, { exact: true })).toBeVisible();
  await expect(typed).toHaveValue('');
  await expect(page).toHaveURL(url);
  expect(await originalComposer!.evaluate((input) => input.isConnected)).toBe(true);
  expect(posts).toEqual([posts[0], posts[0]]);
  expect(posts[0]).toMatchObject({ message: draft });
  await artifactShot(page, { path: testInfo.outputPath('reply.png'), scale: 'css' });
});

async function expectPlayScrollIsolation(page: Page) {
  await expect(page.locator('html')).toHaveCSS('overflow', 'hidden');
  await expect(page.locator('body')).toHaveCSS('position', 'fixed');
}

async function expectChatScrollIsolation(page: Page) {
  await expect(page.locator('html')).toHaveCSS('overflow', 'hidden');
  await expect(page.locator('body')).toHaveCSS('position', 'fixed');
  await expect(page.locator('body')).toHaveCSS('overflow', 'hidden');
  const chat = page.locator('.build-chat-dock[data-state="chat"]');
  await expect(chat.getByRole('log')).toHaveCSS('overflow-y', 'auto');
}

async function applyIOSTouchStyles(page: Page) {
  // Desktop WebKit does not expose -webkit-touch-callout. Use the shipped declarations and preserve their media query.
  const content = await page.evaluate(() => {
    if (CSS.supports('-webkit-touch-callout', 'none')) return '';
    return Array.from(document.styleSheets)
      .filter((sheet) => !sheet.href || new URL(sheet.href).origin === location.origin)
      .flatMap((sheet) => Array.from(sheet.cssRules))
      .flatMap((rule) =>
        rule instanceof CSSSupportsRule && rule.conditionText.replace(/\s/g, '') === '(-webkit-touch-callout:none)'
          ? Array.from(rule.cssRules, (style) => style.cssText)
          : [],
      )
      .join('\n');
  });
  if (content) await page.addStyleTag({ content });
}

/** Check a control's hit target, or temporarily make non-interactive text hittable to check its layer. */
async function topmostAt(control: Locator, checkLayer = false): Promise<string> {
  return control.evaluate((element, checkLayer) => {
    const style = (element as HTMLElement).style;
    const previous = style.pointerEvents;
    if (checkLayer) style.pointerEvents = 'auto';
    const box = element.getBoundingClientRect();
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    if (checkLayer) style.pointerEvents = previous;
    return hit && element.contains(hit) ? 'itself' : (hit?.outerHTML.slice(0, 200) ?? 'nothing');
  }, checkLayer);
}
