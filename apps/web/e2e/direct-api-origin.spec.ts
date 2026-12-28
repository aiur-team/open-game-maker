import { expect as baseExpect, test, type BrowserContext, type Page } from '@playwright/test';

import { startDirectOriginSystem } from './support/direct-origin-system';
import { launchArgs } from './support/gpu';

const expect = baseExpect.configure({ timeout: 20_000 });

test.use({
  ignoreHTTPSErrors: true,
  reducedMotion: 'reduce',
  serviceWorkers: 'block',
  launchOptions: {
    args: [
      ...launchArgs(),
      '--host-resolver-rules=MAP *.test 127.0.0.1',
      '--no-proxy-server',
      '--ignore-certificate-errors',
    ],
  },
});

type Stack = Awaited<ReturnType<typeof startDirectOriginSystem>>;
type LoggedRequest = { origin: string; method: string; pathname: string };
const backendPath = /^\/(api|auth|blobs)(\/|$)/u;
const cardMediaPath = /^\/m\/([^/]+)\/([^/]+)\/[^/]+(?=\/)/u;
const trailerFile = '/media/trailer-landscape.mp4';

function redactMediaPath(pathname: string): string {
  return pathname.replace(cardMediaPath, '/m/$1/$2/[grant]');
}

async function enablePasskeys(page: Page, context: BrowserContext) {
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const addAuthenticator = () =>
    cdp.send('WebAuthn.addVirtualAuthenticator', {
      options: {
        protocol: 'ctap2',
        transport: 'internal',
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    });
  const { authenticatorId } = await addAuthenticator();
  return async () => {
    await cdp.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId });
    await addAuthenticator();
  };
}

async function signInPage(page: Page, context: BrowserContext, stack: Stack, usePreviewProxy: boolean) {
  await page.goto(`${stack.appOrigin}/all`, { waitUntil: 'domcontentloaded' });
  await page.getByLabel('Email').fill('player@example.test');
  await page.getByRole('button', { name: 'Send sign-in link' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  const link = stack.system.outbox()[0]?.text.match(/https?:\/\/\S+/u)?.[0];
  if (!link) throw new Error('No email link in the test outbox');
  expect(new URL(link).origin).toBe(stack.backendOrigin);
  await page.goto(link, { waitUntil: 'domcontentloaded' });
  if (!usePreviewProxy) await page.getByRole('button', { name: 'Add a passkey' }).click();
  await expect(page).toHaveURL((url) => url.origin === stack.appOrigin && url.pathname === '/all');
  const name = page.getByRole('heading', { name: 'Your name' });
  await expect(name).toBeVisible();
  await page.getByLabel('Name', { exact: true }).fill('Test player');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(name).toHaveCount(0);
  const session = (await context.cookies(stack.backendOrigin)).find((cookie) => cookie.name.endsWith('session_token'));
  expect(session).toMatchObject({
    secure: true,
    httpOnly: true,
    sameSite: 'Lax',
    domain: usePreviewProxy ? new URL(stack.appOrigin).hostname : '.ogm.test',
  });
  if (usePreviewProxy) {
    expect((await context.cookies(stack.apiOrigin)).some((cookie) => cookie.name.endsWith('session_token'))).toBe(
      false,
    );
  }
}

async function addPasskeyInAccount(page: Page, stack: Stack) {
  await page.goto(`${stack.appOrigin}/settings/account`, { waitUntil: 'domcontentloaded' });
  const signInMethods = page.getByRole('region', { name: 'Sign-in' });
  const passkeys = signInMethods.getByText('Passkey', { exact: true });
  await expect(signInMethods.getByText('player@example.test')).toBeVisible();
  await expect(passkeys).toHaveCount(1);

  const verification = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      response.url() === `${stack.apiOrigin}/auth/passkey/verify-registration`,
  );
  const [verified] = await Promise.all([
    verification,
    signInMethods.getByRole('button', { name: 'Add a passkey' }).click(),
  ]);
  expect(verified.ok()).toBe(true);
  await expect(passkeys).toHaveCount(2);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(passkeys).toHaveCount(2);
}

async function openPassiveSpotlight(page: Page, stack: Stack) {
  await page.goto(`${stack.appOrigin}/all`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Test game' })).toBeVisible();
  const cover = page.locator('img.game-cover-image').first();
  await expect(cover).toBeVisible();
  await expect.poll(() => cover.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(1);
  await expect(page.locator('.game-trailer-layer video')).toHaveCount(0);
}

async function checkCardMedia(
  page: Page,
  stack: Stack,
  game: { gameId: string; buildId: string },
  requests: LoggedRequest[],
) {
  const trailerRequests = () => requests.filter(({ pathname }) => pathname.endsWith(trailerFile));
  const mediaPrefix = `/m/${game.gameId}/${game.buildId}/[grant]`;
  await openPassiveSpotlight(page, stack);
  expect(requests).toContainEqual({
    origin: stack.gamesOrigin,
    method: 'GET',
    pathname: `${mediaPrefix}/media/thumbnail.png`,
  });
  expect(trailerRequests()).toEqual([]);

  await page.getByRole('button', { name: 'Close game' }).click();
  const card = page.getByRole('button', { name: /^Test game(?:$|:)/u });
  await expect(card).toBeEnabled();
  const response = page.waitForResponse((candidate) => {
    const { origin, pathname } = new URL(candidate.url());
    return origin === stack.gamesOrigin && redactMediaPath(pathname) === `${mediaPrefix}${trailerFile}`;
  });
  const [trailer] = await Promise.all([response, card.click()]);
  expect(trailer.ok()).toBe(true);
  expect(trailer.headers()['cache-control']).toBe('private, max-age=31536000, immutable');
  await expect(page.locator('.game-trailer-layer video[data-playing]')).toBeVisible();
  await page.getByRole('button', { name: 'Close game' }).click();
  await expect(page.locator('video[data-playing]')).toHaveCount(0);

  const fetchedTrailers = trailerRequests();
  await page.goto(`${stack.appOrigin}/`, { waitUntil: 'domcontentloaded' });
  await openPassiveSpotlight(page, stack);
  expect(trailerRequests()).toEqual(fetchedTrailers);
}

async function playGame(page: Page, stack: Stack, requests: LoggedRequest[]) {
  const game = await stack.publishGame();
  await checkCardMedia(page, stack, game, requests);
  await page.goto(`${stack.appOrigin}/g/${game.gameId}`, { waitUntil: 'domcontentloaded' });
  const frame = page.frameLocator('.game-frame iframe');
  await expect(frame.locator('#canvas')).toHaveText('Bridge fixture', { timeout: 60_000 });
  const played = page.frames().find((candidate) => candidate.url().startsWith(stack.gamesOrigin));
  if (!played) throw new Error('The hosted game did not start');
  expect(await played.evaluate(() => self.origin)).toBe('null');
  // The HTML can paint before its module finishes requesting the manifest.
  await expect
    .poll(() => requests, { timeout: 60_000 })
    .toEqual(
      expect.arrayContaining([
        expect.objectContaining({ origin: stack.backendOrigin, pathname: '/api/v1/me' }),
        { origin: stack.backendOrigin, method: 'POST', pathname: '/api/v1/artifacts/frame-bindings' },
        {
          origin: stack.backendOrigin,
          method: 'GET',
          pathname: `/api/v1/artifacts/bytes/${game.gameId}/${game.buildId}/manifest.json`,
        },
        {
          origin: stack.gamesOrigin,
          method: 'POST',
          pathname: `/frame-bootstrap/${game.gameId}/${game.buildId}/index.html`,
        },
      ]),
    );
}

async function signOut(page: Page, context: BrowserContext, stack: Stack) {
  await page.goto(`${stack.appOrigin}/all`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  const more = page.getByRole('button', { name: 'More', exact: true });
  if (await more.isVisible()) await more.click();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect
    .poll(async () => {
      const cookies = await context.cookies(stack.backendOrigin);
      return cookies.some((cookie) => cookie.name.endsWith('session_token'));
    })
    .toBe(false);
}

// The two configurations build the app separately. Keep them on one browser worker.
test.describe.configure({ mode: 'default' });
test.skip(({ isMobile }) => isMobile, 'One Chromium instance covers the origin boundary');
for (const usePreviewProxy of [false, true]) {
  const mode = usePreviewProxy ? 'same-origin preview proxy' : 'sibling API';
  const scenario = test.extend<{ stack: Stack }>({
    stack: [
      // eslint-disable-next-line no-empty-pattern -- Playwright requires fixture dependencies to be destructured.
      async ({}, use) => {
        const stack = await startDirectOriginSystem(usePreviewProxy);
        try {
          await use(stack);
        } finally {
          await stack.close();
        }
      },
      { timeout: 600_000 },
    ],
  });
  scenario(
    `Games and opaque-frame play send backend traffic to the ${mode}`,
    async ({ stack, page, context }, testInfo) => {
      test.setTimeout(240_000);
      const requests: LoggedRequest[] = [];
      // Query strings and games-origin media paths can carry grants. Keep them out of attachments.
      page.on('request', (request) => {
        const { origin, pathname } = new URL(request.url());
        if (backendPath.test(pathname) || pathname.startsWith('/frame-bootstrap/') || cardMediaPath.test(pathname)) {
          requests.push({ origin, pathname: redactMediaPath(pathname), method: request.method() });
        }
      });
      try {
        const replaceAuthenticator = usePreviewProxy ? undefined : await enablePasskeys(page, context);
        await signInPage(page, context, stack, usePreviewProxy);
        await playGame(page, stack, requests);
        if (replaceAuthenticator) {
          await test.step('Add a second passkey in Settings and reload', async () => {
            await replaceAuthenticator();
            await addPasskeyInAccount(page, stack);
          });
        }
        await signOut(page, context, stack);
        if (!usePreviewProxy) {
          // Keep the test on the explicit passkey button flow. The virtual authenticator can complete autofill first.
          await page.addInitScript(() => {
            PublicKeyCredential.isConditionalMediationAvailable = async () => false;
          });
          await page.goto(`${stack.appOrigin}/all`, { waitUntil: 'domcontentloaded' });
          const verification = page.waitForResponse(
            (response) =>
              response.request().method() === 'POST' &&
              response.url() === `${stack.apiOrigin}/auth/passkey/verify-authentication`,
          );
          const [verified] = await Promise.all([
            verification,
            page.getByRole('button', { name: 'Use a passkey' }).click(),
          ]);
          expect(verified.ok()).toBe(true);
          await expect(page).toHaveURL((url) => url.origin === stack.appOrigin && url.pathname === '/all');
          await expect(page.getByRole('heading', { name: 'Test game' })).toBeVisible();
        }
        expect(
          requests.filter(({ origin, pathname }) => backendPath.test(pathname) && origin !== stack.backendOrigin),
        ).toEqual([]);
        expect(
          requests.filter(({ origin, pathname }) => pathname.endsWith(trailerFile) && origin !== stack.gamesOrigin),
        ).toEqual([]);
      } finally {
        const log = requests.map(({ origin, method, pathname }) => `${method} ${origin}${pathname}`).join('\n');
        await testInfo.attach('backend request log', { body: log, contentType: 'text/plain' });
      }
    },
  );
}
