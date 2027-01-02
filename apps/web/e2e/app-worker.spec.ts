import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { connect } from 'node:net';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { connect as tlsConnect } from 'node:tls';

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
import { checkGame, openGame } from '../tools/check-game.mjs';
import { BUILD_SHA, REAL_GAME, startDirectOriginSystem } from './support/direct-origin-system';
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
async function requestEmail(page: Page, stack: Stack, email = 'player@example.test'): Promise<string> {
  const sent = stack.system.outbox().length;
  await showEmailForm(page);
  await page.goto(`${stack.appOrigin}/all`, { waitUntil: 'domcontentloaded' });
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Send sign-in link' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  return stack.system.outbox()[sent]?.text ?? '';
}

/** After the link or the code the app offers a passkey, then asks a new account for its name. */
async function finishSignIn(page: Page, stack: Stack, answer: 'Add a passkey' | 'Not now') {
  await page.getByRole('button', { name: answer }).click();
  // The games list may already have added its selected game to the address.
  await expect(page).toHaveURL((url) => url.origin === stack.appOrigin && url.pathname === '/all');
  const name = page.getByRole('heading', { name: 'Your name' });
  const signedIn = page.getByRole('button', { name: 'Menu', exact: true });
  await expect(name.or(signedIn).first()).toBeVisible();
  if (await name.isVisible()) {
    await page.getByLabel('Name', { exact: true }).fill('Test player');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(name).toHaveCount(0);
  }
}

async function signInWithLink(page: Page, stack: Stack, email?: string) {
  const link = (await requestEmail(page, stack, email)).match(/https?:\/\/\S+/u)?.[0];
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
const viaEdge = () => ({ server: `http://127.0.0.1:${(proxy.address() as AddressInfo).port}` });
// eslint-disable-next-line no-empty-pattern -- Playwright requires fixture dependencies to be destructured.
test.beforeAll(async ({}, { project }) => {
  if (project.use.isMobile) return; // every test is skipped there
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
    let game: Awaited<ReturnType<Stack['publishGame']>> | undefined;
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

/** The test game belongs to the first account that signs in. Players and owners take different ways into a game. */
const accounts = { owner: 'player@example.test', player: 'peer@example.test' };
type Who = keyof typeof accounts;
const sessions: Partial<Record<Who, { name: string; value: string }>> = {};
async function signedIn(who: Who) {
  if (sessions[who]) return sessions[who];
  const browser = await chromium.launch({ args: launchArgs(), proxy: viaEdge() });
  try {
    const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: 'block' });
    await signInWithLink(await context.newPage(), stack, accounts[who]);
    const { name, value } = (await sessionCookies(context, stack))[0]!;
    return (sessions[who] = { name, value });
  } finally {
    await browser.close();
  }
}

/** Chromium keeps no file from a server whose certificate it only tolerates. This names the edge's key as a good one. */
const trustEdge = () =>
  new Promise<string>((resolve, reject) => {
    const socket = tlsConnect({ host: '127.0.0.1', port: stack.edgePort, rejectUnauthorized: false }, () => {
      const key = socket.getPeerX509Certificate()!.publicKey.export({ type: 'spki', format: 'der' });
      socket.destroy();
      resolve(`--ignore-certificate-errors-spki-list=${createHash('sha256').update(key).digest('base64')}`);
    }).once('error', reject);
  });

/** The check that ogm-railway-deploy runs before a new API stays (#3308), on the test game. Returns what it said. */
async function deployCheck(who: Who = 'player', openMs?: number): Promise<string[]> {
  await signedIn('owner');
  const { gameId } = await stack.publishGame();
  const said: string[] = [];
  const check = checkGame({
    origin: stack.appOrigin,
    game: gameId,
    cookie: await signedIn(who),
    delivery: true,
    launch: { args: [...launchArgs(), await trustEdge()], proxy: viaEdge() },
    openMs,
    limitMs: REAL_GAME ? 400_000 : 100_000,
    picture: test.info().outputPath(`${who}.png`),
    say: (line: string) => said.push(line),
  });
  await check.catch((error: Error) => {
    throw new Error([`${who}: ${error.message}`, ...said].join('\n'));
  });
  return said;
}

/** A shared link and an email invitation name no mode. Production has only the live version to open (#3723). */
async function openSharedLink(who: Who) {
  const browser = await chromium.launch({ args: launchArgs(), proxy: viaEdge() });
  try {
    const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: 'block' });
    await context.addCookies([{ ...(await signedIn(who)), url: stack.appOrigin }]);
    const address = `${stack.appOrigin}/g/${(await stack.publishGame()).gameId}`;
    await openGame(await context.newPage(), address, 60_000, (said: string) => new Error(`${who}: ${said}`));
  } finally {
    await browser.close();
  }
}

// Runs before anything uploads the game: until then its files come through the API.
test('the deploy check plays a game, and refuses one that comes through the API or does not open', async () => {
  test.setTimeout(REAL_GAME ? 1_500_000 : 480_000);
  await expect(deployCheck()).rejects.toThrow('a game file came through the API');
  await stack.uploadGame();
  const plays = [
    expect.stringMatching(/^PASS the game opens/u),
    'PASS it draws a picture',
    expect.stringMatching(/^PASS it answers/u),
    expect.stringMatching(/^files: \d+ from https:\/\/app\.ogm\.test:\d+, \d+ from https:\/\/games\.ogm\.test:\d+ \(/u),
    'PASS no file came through the API, and hashed files are kept for good',
    expect.stringMatching(/^PASS a second visit downloads /u),
  ];
  // A real game's loading picture still comes through the studio's API (#3723).
  if (!REAL_GAME) expect(await deployCheck()).toEqual(plays);
  const back = await stack.switchToProductionApi();
  try {
    // Production opens a game only once the studio has stored the design of its live version (#3723).
    await expect(deployCheck('player', 60_000)).rejects.toThrow(
      /the game does not open: .*refused: HTTP 404 \/api\/v1\//u,
    );
    await stack.system.storePublishedDesigns();
    expect(await deployCheck()).toEqual(plays);
    expect(await deployCheck('owner')).toEqual(plays);
    await openSharedLink('player');
    await openSharedLink('owner');
  } finally {
    await back();
  }
});

test('a published game opens and plays with the API from its Railway image', async () => {
  // eslint-disable-next-line no-restricted-properties
  test.skip(!process.env.OGM_DELIVERY_DRY_RUN, 'ops/bin/ogm-delivery-dry-run runs this: it builds two images');
  test.setTimeout(900_000);
  // Both accounts, the published game and its design have to be in the copy of the data.
  await signedIn('owner');
  await signedIn('player');
  await stack.publishGame();
  await stack.uploadGame();
  await stack.system.storePublishedDesigns();
  const back = await stack.switchToProductionApi(true);
  try {
    await deployCheck('player');
    await deployCheck('owner');
    await openSharedLink('player');
    await openSharedLink('owner');
  } finally {
    await back();
  }
});

// #3324: with the build on Cloudflare, the games host and the API serve none of its bytes, and the device keeps them.
// OGM_GAMES_WORKER_BUILD=<a game's dist> runs the same check on a real game (docs/ops/asset-cdn.md).
// eslint-disable-next-line no-empty-pattern -- Playwright requires fixture dependencies to be destructured.
test('a published game comes from the games Worker alone, and a second visit downloads none of it again', async ({}, testInfo) => {
  test.setTimeout(240_000);
  let game: Awaited<ReturnType<Stack['publishGame']>> | undefined;
  const engines: [BrowserType, string[]][] = [[chromium, launchArgs()]];
  if (existsSync(webkit.executablePath())) engines.push([webkit, []]);
  for (const [engine, args] of engines) {
    // On disk: Playwright's WebKit forgets Cache Storage at every reload of a context that lives in memory only.
    const context = await engine.launchPersistentContext(testInfo.outputPath(engine.name()), {
      args,
      proxy: viaEdge(),
      ignoreHTTPSErrors: true,
      serviceWorkers: 'block',
    });
    try {
      context.setDefaultTimeout(20_000);
      await signInWithLink(await context.newPage(), stack);
      if (!game) {
        game = await stack.publishGame();
        await stack.uploadGame();
        // Whoever may edit the game gets a second frame as soon as the app knows its release. A player gets one.
        stack.system.setAccountRole('player@example.test', 'player');
      }
      const page = await context.newPage();
      const frame = page.frameLocator('.game-frame iframe');
      const open = async () => {
        stack.served.length = 0;
        await page.goto(`${stack.appOrigin}/g/${game!.gameId}`, { waitUntil: 'domcontentloaded' });
        if (REAL_GAME) await expect(frame.locator('canvas').first()).toBeVisible({ timeout: 90_000 });
        else await expect(frame.locator('#canvas')).toHaveText('Bridge fixture', { timeout: 60_000 });
        // The page is there before the game runs. The app takes its loading picture away once the game has started.
        await expect(page.locator('.game-loading-layer:not(.is-done)')).toHaveCount(0, { timeout: 90_000 });
      };
      let visits = 0;
      const visit = async () => {
        await open();
        // The game's own code must not find the player's token in its address.
        expect(await frame.locator('body').evaluate(() => new URLSearchParams(location.search).has('t'))).toBe(false);
        // Until no file has arrived for a second.
        for (let before = -1; before !== stack.served.length; await page.waitForTimeout(1_000))
          before = stack.served.length;
        const lines = stack.served.map(({ host, method, path, status, bytes, encoding = '-' }) =>
          [status, bytes, encoding, method, host, path].join(' '),
        );
        await testInfo.attach(`${engine.name()} served`, { body: lines.join('\n'), contentType: 'text/plain' });
        await writeFile(testInfo.outputPath(`${engine.name()}-${++visits}.txt`), lines.join('\n'));
        const old = /^\/(?:frame-bootstrap|frame-runtime|h)\/|^\/api\/v1\/artifacts\/(?:bytes|frame-bindings)/u;
        expect(stack.served.filter(({ host, path }) => host !== 'games.ogm.test' && old.test(path))).toEqual([]);
        return stack.served
          .filter(({ host }) => host === 'games.ogm.test')
          .map(({ path, status }) => `${status} ${path.replace(`/g/${game!.gameId}/${game!.buildId}/`, '')}`);
      };
      const first = await visit();
      expect(first).toEqual(expect.arrayContaining(['200 files.json', '200 index.html']));
      expect(first.filter((line) => /^200 [0-9a-f]{64}\./u.test(line)).length).toBeGreaterThan(4);
      expect(new Set(first).size).toBe(first.length);
      // The app checks each file's hash, so a compressed one arrived whole.
      const scripts = stack.served.filter(({ host, path }) => host === 'games.ogm.test' && path.endsWith('.js'));
      expect([...new Set(scripts.map(({ encoding }) => encoding))]).toEqual([expect.stringMatching(/^(?:br|gzip)$/u)]);
      const second = await visit();
      expect(second).toEqual(expect.arrayContaining(['200 index.html', '204 files.json']));
      // A real game may play another song this time, but what the device already has never comes again.
      expect(second.filter((line) => line !== '200 index.html' && first.includes(line))).toEqual([]);

      // The Worker stops answering while the game runs: what it asks for now comes from the games host.
      stack.setGamesWorker(false);
      const read = () => frame.locator('body').evaluate(async () => (await fetch('./design/design.json')).status);
      expect(await read()).toBe(200);
      const bytes = `/api/v1/artifacts/bytes/${game.gameId}/${game.buildId}/design/design.json`;
      expect(stack.served.filter(({ path, status }) => path === bytes && status === 200)).toHaveLength(1);

      // The connection is gone for a few seconds, as on the way from Wi-Fi to mobile data. A game gets files again
      // afterwards, whether it started from the Worker or from the games host. The games host comes last: a game from
      // there keeps the file on the device, and then nobody needs a connection for it.
      for (const fromWorker of [true, false]) {
        stack.setGamesWorker(fromWorker);
        await open();
        const entry = `200 games.ogm.test /g/${game.gameId}/${game.buildId}/index.html`;
        expect(stack.served.map(({ status, host, path }) => `${status} ${host} ${path}`).includes(entry)).toBe(
          fromWorker,
        );
        await context.setOffline(true);
        expect(await read()).toBe(503);
        await page.waitForTimeout(3_000);
        await context.setOffline(false);
        expect(await read()).toBe(200);
      }
      stack.setGamesWorker(true);
      // A newer version comes out, then the Worker fails: a running game still gets a file it has not loaded yet (#3830).
      await page.evaluate(() => caches.delete('ogm-cas-v1'));
      await open();
      const bringBack = game.replace();
      stack.setGamesWorker(false);
      expect(await read()).toBe(200);
      bringBack();
      stack.setGamesWorker(true);
    } finally {
      await context.close();
    }
  }
});

// Runs last: the app offers a passkey only while the account has none.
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
      // The games list adds the selected game to its address as soon as it opens.
      await expect(page).toHaveURL((url) => url.origin === stack.appOrigin && url.pathname === '/all');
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
