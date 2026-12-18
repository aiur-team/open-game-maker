import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { connect } from 'node:net';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { chromium, expect as baseExpect, test, webkit, type BrowserType, type Page } from '@playwright/test';

import { startDirectOriginSystem } from './support/direct-origin-system';
import { launchArgs } from './support/gpu';

// #3305: Netlify carries only the app shell plus a same-site /api and /auth proxy, never asset bytes. Every game byte,
// media file and blob must come from the asset origin, in Safari's engine too, and sign-in must survive a reload.
const expect = baseExpect.configure({ timeout: 20_000 });
const byteRoute = /^\/(?:blobs\/|api\/v1\/artifacts\/(?:bytes|live-bytes|preview-bytes|media|blob)\/)/u;
type Stack = Awaited<ReturnType<typeof startDirectOriginSystem>>;
type Logged = { origin: string; method: string; pathname: string };

/** WebKit has no host-resolver flag, so both engines reach the *.test hosts through this CONNECT proxy. */
async function edgeProxy(edgePort: number): Promise<Server> {
  const server = createServer((_request, response) => response.writeHead(405).end());
  server.on('connect', (_request, socket, head) => {
    const upstream = connect(edgePort, '127.0.0.1', () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      upstream.write(head);
      upstream.pipe(socket);
      socket.pipe(upstream);
    });
    upstream.on('error', () => socket.destroy());
    socket.on('error', () => upstream.destroy());
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return server;
}

async function signIn(page: Page, stack: Stack) {
  const sent = stack.system.outbox().length;
  await page.goto(`${stack.appOrigin}/all`, { waitUntil: 'domcontentloaded' });
  await page.getByLabel('Email').fill('player@example.test');
  await page.getByRole('button', { name: 'Send sign-in link' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  const link = stack.system.outbox()[sent]?.text.match(/https?:\/\/\S+/u)?.[0];
  if (!link) throw new Error('No email link in the test outbox');
  expect(new URL(link).origin).toBe(stack.appOrigin);
  await page.goto(link, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Not now' }).click();
  await expect(page).toHaveURL(`${stack.appOrigin}/all`);
  const name = page.getByRole('heading', { name: 'Your name' });
  const signedIn = page.getByRole('button', { name: 'Menu', exact: true });
  await expect(name.or(signedIn).first()).toBeVisible();
  if (await name.isVisible()) {
    await page.getByLabel('Name', { exact: true }).fill('Test player');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(name).toHaveCount(0);
  }
}

test.skip(({ isMobile }) => isMobile, 'The spec launches Chromium and WebKit itself');
// eslint-disable-next-line no-empty-pattern -- Playwright requires fixture dependencies to be destructured.
test('the proxied public app reads /api and /auth on its origin and every asset byte from the asset origin', async ({}, testInfo) => {
  test.setTimeout(600_000);
  const stack = await startDirectOriginSystem(false, true);
  const proxy = await edgeProxy(stack.edgePort);
  const log: string[] = [];
  try {
    let game: Awaited<ReturnType<Stack['publishGame']>> | undefined;
    const engines: [BrowserType, string[]][] = [[chromium, launchArgs()]];
    // CI installs only Chromium; WebKit runs wherever it is installed (the local proof), and its absence is reported.
    if (existsSync(webkit.executablePath())) engines.push([webkit, []]);
    else testInfo.annotations.push({ type: 'skipped-engine', description: 'webkit is not installed' });
    for (const [engine, args] of engines) {
      const browser = await engine.launch({
        args,
        proxy: { server: `http://127.0.0.1:${(proxy.address() as AddressInfo).port}` },
      });
      try {
        const context = await browser.newContext({
          ignoreHTTPSErrors: true,
          serviceWorkers: 'block',
          reducedMotion: 'reduce',
        });
        const page = await context.newPage();
        const requests: Logged[] = [];
        log.push(`# ${engine.name()}`);
        page.on('request', (request) => {
          const { origin, pathname } = new URL(request.url());
          if (/^\/(?:api|auth|blobs)\//u.test(pathname)) requests.push({ origin, pathname, method: request.method() });
        });
        // Statuses only, never query strings: asset passes ride in them.
        page.on('response', (response) => {
          const { origin, pathname } = new URL(response.url());
          if (/^\/(?:api|auth|blobs)\//u.test(pathname)) log.push(`${response.status()} ${origin}${pathname}`);
        });
        page.on('requestfailed', (request) => {
          const { origin, pathname } = new URL(request.url());
          log.push(`failed ${request.failure()?.errorText ?? ''} ${origin}${pathname}`);
        });
        page.on('console', (message) => {
          if (message.type() === 'error') log.push(`console ${message.text().slice(0, 300)}`);
        });
        await signIn(page, stack);
        // The session cookie is the app host's own, so it survives a reload in Safari's engine.
        await page.reload({ waitUntil: 'domcontentloaded' });
        await expect(page.getByLabel('Email')).toHaveCount(0);
        expect(await page.evaluate(async () => (await fetch('/api/v1/me')).status)).toBe(200);
        game ??= await stack.publishGame();

        await page.goto(`${stack.appOrigin}/g/${game.gameId}`, { waitUntil: 'domcontentloaded' });
        const frame = page.frameLocator('.game-frame iframe');
        await expect(frame.locator('#canvas')).toHaveText('Bridge fixture', { timeout: 60_000 });
        await expect
          .poll(() => requests, { timeout: 60_000 })
          .toEqual(
            expect.arrayContaining([
              expect.objectContaining({ origin: stack.appOrigin, pathname: '/api/v1/me' }),
              expect.objectContaining({ origin: stack.appOrigin, pathname: expect.stringMatching(/^\/auth\//u) }),
              { origin: stack.appOrigin, method: 'POST', pathname: '/api/v1/artifacts/frame-bindings' },
              {
                origin: stack.assetOrigin,
                method: 'GET',
                pathname: `/api/v1/artifacts/bytes/${game.gameId}/${game.buildId}/manifest.json`,
              },
            ]),
          );
        log.push(
          `# ${engine.name()}`,
          ...requests.map(({ origin, method, pathname }) => `${method} ${origin}${pathname}`),
        );
        expect(
          requests.filter(({ origin, pathname }) => origin === stack.appOrigin && byteRoute.test(pathname)),
        ).toEqual([]);
        expect(requests.filter(({ origin }) => origin !== stack.appOrigin && origin !== stack.assetOrigin)).toEqual([]);
      } finally {
        await browser.close();
      }
    }
  } finally {
    await testInfo.attach('request log', { body: log.join('\n'), contentType: 'text/plain' });
    await writeFile(testInfo.outputPath('request-log.txt'), log.join('\n'));
    const closed = new Promise<void>((resolve) => proxy.close(() => resolve()));
    proxy.closeAllConnections();
    await closed;
    await stack.close();
  }
});
