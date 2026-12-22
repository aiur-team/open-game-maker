import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { connect } from 'node:net';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import {
  chromium,
  expect as baseExpect,
  test,
  webkit,
  type BrowserContext,
  type BrowserType,
  type Page,
} from '@playwright/test';

import { checkApp } from '../tools/check-app.mjs';
import { checkGame } from '../tools/check-game.mjs';
import { BUILD_SHA, startDirectOriginSystem } from './support/direct-origin-system';
import { launchArgs } from './support/gpu';

// #3644: the app's Cloudflare Worker, run by the local Workers runtime in front of the real API. It carries the app shell
// plus a same-site /api and /auth proxy, never asset bytes (#3305): every game byte, media file and blob must come from
// the asset origin, in Safari's engine too. Every way to sign in must work on the app's own host and survive a reload.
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

/** With Google on, only an invitation shows the email form. Tell the page that Google is off to get it. */
const showEmailForm = (page: Page) =>
  page.route('**/auth/providers', (route) => route.fulfill({ json: { providers: ['magic-link', 'passkey'] } }));

/** Ask for a sign-in email on the app and read it. */
async function requestEmail(page: Page, stack: Stack): Promise<string> {
  const sent = stack.system.outbox().length;
  await showEmailForm(page);
  await page.goto(`${stack.appOrigin}/all`, { waitUntil: 'domcontentloaded' });
  await page.getByLabel('Email').fill('player@example.test');
  await page.getByRole('button', { name: 'Send sign-in link' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  return stack.system.outbox()[sent]?.text ?? '';
}

/** After the link or the code the app offers a passkey, then asks a new account for its name. */
async function finishSignIn(page: Page, stack: Stack, answer: 'Add a passkey' | 'Not now') {
  await page.getByRole('button', { name: answer }).click();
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

async function signInWithLink(page: Page, stack: Stack) {
  const link = (await requestEmail(page, stack)).match(/https?:\/\/\S+/u)?.[0];
  if (!link) throw new Error('No email link in the test outbox');
  expect(new URL(link).origin).toBe(stack.appOrigin);
  await page.goto(link, { waitUntil: 'domcontentloaded' });
  await finishSignIn(page, stack, 'Not now');
}

const sessionCookies = async (context: BrowserContext, stack: Stack) =>
  (await context.cookies(stack.appOrigin)).filter(({ name }) => name.endsWith('session_token'));

async function signOut(page: Page, context: BrowserContext, stack: Stack) {
  const status = await page.evaluate(async () => {
    const init = { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' };
    return (await fetch('/auth/sign-out', init)).status;
  });
  expect(status).toBe(200);
  expect(await sessionCookies(context, stack)).toEqual([]);
}

test.skip(({ isMobile }) => isMobile, 'The spec launches Chromium and WebKit itself');
// One worker for the whole file, so the two tests share one build and one stack.
test.describe.configure({ mode: 'default' });
let stack: Stack;
let proxy: Server;
let game: Awaited<ReturnType<Stack['publishGame']>> | undefined;
const viaEdge = () => ({ server: `http://127.0.0.1:${(proxy.address() as AddressInfo).port}` });
test.beforeAll(async () => {
  test.setTimeout(300_000);
  stack = await startDirectOriginSystem(false, true);
  proxy = await edgeProxy(stack.edgePort);
});
test.afterAll(async () => {
  proxy?.closeAllConnections();
  proxy?.close();
  await stack?.close();
});

// eslint-disable-next-line no-empty-pattern -- Playwright requires fixture dependencies to be destructured.
test('the public app reads /api and /auth on its origin and every asset byte from the asset origin', async ({}, testInfo) => {
  test.setTimeout(240_000);
  const log: string[] = [];
  try {
    const engines: [BrowserType, string[]][] = [[chromium, launchArgs()]];
    // CI installs only Chromium; WebKit runs wherever it is installed (the local proof), and its absence is reported.
    if (existsSync(webkit.executablePath())) engines.push([webkit, []]);
    else testInfo.annotations.push({ type: 'skipped-engine', description: 'webkit is not installed' });
    for (const [engine, args] of engines) {
      const browser = await engine.launch({ args, proxy: viaEdge() });
      try {
        const context = await browser.newContext({
          ignoreHTTPSErrors: true,
          serviceWorkers: 'block',
          reducedMotion: 'reduce',
        });
        context.setDefaultTimeout(20_000);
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
        await signInWithLink(page, stack);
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
  }
});

// ogm-railway-deploy runs this check before a new API stays (#3308). The app, the game and the data are the same in both
// halves; only the API's role differs.
test('the deploy check plays a game, and refuses the production API while no game opens through it', async () => {
  test.setTimeout(300_000);
  const browser = await chromium.launch({ args: launchArgs(), proxy: viaEdge() });
  let cookie: { name: string; value: string };
  try {
    const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: 'block' });
    await signInWithLink(await context.newPage(), stack);
    cookie = (await sessionCookies(context, stack))[0]!;
  } finally {
    await browser.close();
  }
  const { gameId } = (game ??= await stack.publishGame());
  const said: string[] = [];
  const play = (options: { delivery?: boolean; openMs?: number } = {}) =>
    checkGame({
      origin: stack.appOrigin,
      game: gameId,
      cookie: { name: cookie.name, value: cookie.value },
      launch: { args: launchArgs(), proxy: viaEdge() },
      context: { ignoreHTTPSErrors: true },
      say: (line: string) => said.push(line),
      ...options,
    });
  await play();
  expect(said.map((line) => line.replace(/ \(.*/u, ''))).toEqual([
    'PASS the game opens',
    'PASS it draws a picture',
    'PASS it answers',
    expect.stringMatching(/^files: \d+ from /u),
  ]);
  // Without the games Worker a game's files still come through the API, which the agreed rules forbid in production.
  await expect(play({ delivery: true })).rejects.toThrow('a game file came through the API');

  const back = await stack.switchToProductionApi();
  try {
    // #3723: once the production role lets a game open, expect it to play here, with { delivery: true }.
    await expect(play({ openMs: 60_000 })).rejects.toThrow(/the game does not open: .*refused: HTTP 404 \/api\/v1\//u);
  } finally {
    back();
  }
});

// Runs after the others: the app offers a passkey only while the account has none.
test('an emailed code, a passkey and Google each sign in on the app host', async () => {
  test.setTimeout(120_000);
  const browser = await chromium.launch({ args: launchArgs(), proxy: viaEdge() });
  try {
    const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: 'block' });
    context.setDefaultTimeout(20_000);
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send('WebAuthn.enable');
    const options = {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
    } as const;
    await cdp.send('WebAuthn.addVirtualAuthenticator', {
      options: { ...options, isUserVerified: true, automaticPresenceSimulation: true },
    });
    // Keep to the explicit button: the virtual authenticator can complete autofill first.
    await page.addInitScript(() => {
      PublicKeyCredential.isConditionalMediationAvailable = async () => false;
    });
    const signedIn = async () => {
      await expect(page).toHaveURL(`${stack.appOrigin}/all`);
      await expect(page.getByRole('button', { name: 'Menu', exact: true })).toBeVisible();
      // Host-only (no leading dot): the app's host owns the session, so Safari keeps it.
      const cookies = await sessionCookies(context, stack);
      expect(cookies).toMatchObject([{ domain: new URL(stack.appOrigin).hostname, secure: true, httpOnly: true }]);
    };

    await test.step('emailed code', async () => {
      const code = (await requestEmail(page, stack)).match(/enter this code on the sign-in screen: (\S+)/u)?.[1];
      if (!code) throw new Error('No sign-in code in the test outbox');
      await page.getByLabel('Enter code').fill(code);
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      await finishSignIn(page, stack, 'Add a passkey');
      await signedIn();
      await page.unroute('**/auth/providers');
    });
    await test.step('passkey', async () => {
      await signOut(page, context, stack);
      await page.goto(`${stack.appOrigin}/all`, { waitUntil: 'domcontentloaded' });
      await page.getByRole('button', { name: 'Use a passkey' }).click();
      await signedIn();
      await signOut(page, context, stack);
    });
    await test.step('Google', async () => {
      // Google's page sends the browser back to the app's /auth/callback/google with a code.
      await context.route('https://accounts.google.com/**', (route) => {
        const asked = new URL(route.request().url()).searchParams;
        const back = new URL(asked.get('redirect_uri')!);
        expect(back.href).toBe(`${stack.appOrigin}/auth/callback/google`);
        back.search = new URLSearchParams({ code: 'google-code', state: asked.get('state')! }).toString();
        const body = `<script>location.replace(${JSON.stringify(back.href)})</script>`;
        return route.fulfill({ contentType: 'text/html', body });
      });
      await page.goto(`${stack.appOrigin}/all`, { waitUntil: 'domcontentloaded' });
      await page.getByRole('button', { name: 'Continue with Google' }).click();
      await signedIn();
    });
    // ogm-app-deploy runs this against a new version's own address, before the app's host points at that version.
    await test.step('the check before a switch', async () => {
      const [cookie] = await sessionCookies(context, stack);
      const passed: string[] = [];
      const check = (sha: string, markerMs?: number) =>
        checkApp({
          origin: stack.staticOrigin,
          sha,
          markerMs,
          cookie: { name: cookie!.name, value: cookie!.value },
          launch: { args: launchArgs() },
          context: { ignoreHTTPSErrors: true },
          say: (line: string) => passed.push(line),
        });
      await check(BUILD_SHA);
      expect(passed).toEqual([`PASS build ${BUILD_SHA.slice(0, 12)}`, 'PASS sign-in page', 'PASS games list']);
      await expect(check('f'.repeat(40), 0)).rejects.toThrow(`the build is ${BUILD_SHA}, not ffff`);
    });
  } finally {
    await browser.close();
  }
});
