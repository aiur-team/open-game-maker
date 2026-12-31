import { expect, test, type Page } from '@playwright/test';

import { GOOGLE_CHOOSER, installAuthRoutes } from './fixtures/auth-routes';
import { GAMES_PAGE } from './support/games-page';

test.use({ serviceWorkers: 'block' });

const primaryActionGlow = /rgb\(148, 215, 66\) 0px 12px 30px -10px$/;
// A page load boots the whole app again; on a busy CI runner its first render can take longer than the default 5 s (#3469).
const APP_BOOT = { timeout: 20_000 };

test('Play goes straight to the magic-link sent state', async ({ page }) => {
  await installAuthRoutes(page);
  await page.goto('/');

  const start = page.getByRole('button', { name: 'Play', exact: true });
  await expect(start).toHaveCSS('box-shadow', primaryActionGlow);
  await start.click();
  await expect(page).toHaveURL(/\/signin\?next=%2Fall$/);
  const sendButton = page.getByRole('button', { name: 'Send sign-in link' });
  expect((await sendButton.boundingBox())!.height).toBeGreaterThanOrEqual(64);
  const passkey = page.getByRole('button', { name: 'Use a passkey' });
  await expect(passkey).toHaveCSS('background-color', 'rgb(242, 234, 214)');
  await expect(passkey).toHaveCSS('color', 'rgb(29, 27, 22)');
  await expect(passkey).toHaveAttribute('type', 'button');
  await page.getByLabel('Email').fill('kim@example.com');
  await sendButton.click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
});

test('Play leads to Google when it is configured', async ({ page }) => {
  await installAuthRoutes(page, { google: true });
  await page.route('https://accounts.google.com/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<title>Google</title>' }),
  );
  await page.goto('/');

  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(page).toHaveURL(/\/signin\?next=%2Fall$/);
  const google = page.getByRole('button', { name: 'Continue with Google' });
  expect((await google.boundingBox())!.height).toBeGreaterThanOrEqual(64);
  await expect(google).toHaveCSS('box-shadow', primaryActionGlow);
  await expect(page.getByLabel('Email')).toHaveCount(0);
  await google.click();
  await expect(page).toHaveURL(GOOGLE_CHOOSER);
});

test('a protected route sends a signed-out visitor to sign in and preserves next', async ({ page }) => {
  await installAuthRoutes(page);
  await page.goto('/all?test');

  await expect(page).toHaveURL(/\/signin\?next=%2Fall$/);
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
});

test('a signed-in creator lands on the games screen without a GitHub step', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true, github: 'octocat' });
  await page.goto('/');

  await page.getByRole('button', { name: 'Play', exact: true }).click();
  // Creators never connect GitHub: the instance operator installed the App on the instance repository once.
  await expect(page).toHaveURL(GAMES_PAGE);
  await expect(page).not.toHaveURL(/\/connect\/github/);
});

test('the GitHub App setup callback still shows the installation to the operator', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true, github: 'octocat' });
  await page.goto('/connect/github');

  await expect(page.getByText('@octocat')).toBeVisible();
  await expect(page.getByRole('button', { name: /private/i })).toHaveAttribute('aria-pressed', 'true');
});

test('passkey registration makes one options and verify request per click', async ({ page, baseURL }) => {
  if (!baseURL) throw new Error('Playwright baseURL is required for the passkey test.');
  const registration = { options: 0, verify: 0, rejectFirstVerify: true };
  await installAuthRoutes(page, { signedIn: true, passkeyRegistration: registration });
  await installVirtualAuthenticator(page);

  const signInUrl = new URL('/signin?next=%2Fall&magic=1', baseURL);
  signInUrl.hostname = 'localhost';
  await page.goto(signInUrl.href);
  await expect(page.getByRole('button', { name: 'Add a passkey' })).toBeVisible();
  expect(registration).toMatchObject({ options: 0, verify: 0 });
  await page.getByRole('button', { name: 'Add a passkey' }).click({ force: true });
  await expect(page.getByRole('alert')).toContainText('You can still sign in with an email link.');
  expect(registration).toMatchObject({ options: 1, verify: 1 });

  await page.getByRole('button', { name: 'Add a passkey' }).click({ force: true });
  await expect(page).toHaveURL(GAMES_PAGE);
  expect(registration).toMatchObject({ options: 2, verify: 2 });
});

test('leaving passkey enrollment aborts an in-flight verification request', async ({ page, baseURL }) => {
  if (!baseURL) throw new Error('Playwright baseURL is required for the passkey test.');
  let releaseVerification!: () => void;
  const verifyGate = new Promise<void>((resolve) => (releaseVerification = resolve));
  const registration = { options: 0, verify: 0, verifyGate };
  await installAuthRoutes(page, { signedIn: true, passkeyRegistration: registration });
  await installVirtualAuthenticator(page);

  const signInUrl = new URL('/signin?next=%2Fall&magic=1', baseURL);
  signInUrl.hostname = 'localhost';
  await page.goto(signInUrl.href);
  const failedVerification = page.waitForEvent('requestfailed', {
    predicate: (request) => new URL(request.url()).pathname === '/auth/passkey/verify-registration',
    timeout: 5_000,
  });
  await page.getByRole('button', { name: 'Add a passkey' }).click({ force: true });
  await expect.poll(() => registration.verify).toBe(1);

  await page.evaluate(() => {
    history.pushState(null, '', '/');
    dispatchEvent(new PopStateEvent('popstate'));
  });

  const request = await failedVerification;
  expect(request.failure()?.errorText).toContain('ERR_ABORTED');
  await expect(page).toHaveURL(/\/$/);
  releaseVerification();
  await expect(page).not.toHaveURL(GAMES_PAGE);
});

test('Account refreshes the passkey list after enrollment succeeds', async ({ page, baseURL }) => {
  if (!baseURL) throw new Error('Playwright baseURL is required for the passkey test.');
  const registration = { options: 0, verify: 0, rejectFirstVerify: true };
  await installAuthRoutes(page, { signedIn: true, passkeys: [], passkeyRegistration: registration });
  await installVirtualAuthenticator(page);
  await page.route(
    '**/auth/passkey/list-user-passkeys',
    (route) => route.fulfill({ status: 503, json: { message: 'Temporarily unavailable' } }),
    { times: 1 },
  );

  const accountUrl = new URL('/settings/account', baseURL);
  accountUrl.hostname = 'localhost';
  const firstList = passkeyListResponse(page);
  await page.goto(accountUrl.href);
  expect((await firstList).status()).toBe(503);

  const signIn = page.getByRole('region', { name: 'Sign-in' });
  await expect(signIn.getByText('Could not load passkeys.')).toBeVisible(APP_BOOT);
  await expect(signIn.getByText('Email link', { exact: true })).toBeVisible();
  await expect(signIn.getByText('kim@example.com', { exact: true })).toBeVisible();
  const add = signIn.getByRole('button', { name: 'Add a passkey' });
  expect(registration).toMatchObject({ options: 0, verify: 0 });
  await add.focus();
  await expect(add).toBeFocused();
  await add.press('Enter');
  await expect(signIn.getByRole('alert')).toContainText('Password manager could not save the passkey.');
  await expect(signIn.getByText('Could not load passkeys.')).toBeVisible();
  expect(registration).toMatchObject({ options: 1, verify: 1 });

  await add.click();
  await expect(signIn.getByText('This phone', { exact: true })).toBeVisible();
  await expect(signIn.getByRole('alert')).toHaveCount(0);
  await expect(page).toHaveURL(accountUrl.href);
  expect(registration).toMatchObject({ options: 2, verify: 2 });

  // The reloaded page must list the passkey from the server, not from the earlier page's state.
  const reloadedList = passkeyListResponse(page);
  await page.reload();
  expect(await (await reloadedList).json()).toEqual([{ id: 'pk1', name: 'This phone', userId: 'u1' }]);
  await expect(signIn.getByText('This phone', { exact: true })).toBeVisible(APP_BOOT);
});

test('Account keeps the email sign-in address when the provider does not offer passkeys', async ({ page }) => {
  await installAuthRoutes(page, {
    signedIn: true,
    passkeyAvailable: false,
    passkeys: [
      { id: 'old-key', name: null, userId: 'u1' },
      { id: 'other-key', name: 'Another account', userId: 'u2' },
    ],
  });
  const providers = page.waitForResponse('**/auth/providers');
  await page.goto('/settings/account');
  await (await providers).finished();

  const signIn = page.getByRole('region', { name: 'Sign-in' });
  await expect(signIn.getByText('Email link', { exact: true })).toBeVisible();
  await expect(signIn.getByText('kim@example.com', { exact: true })).toBeVisible();
  await expect(signIn.getByText('Passkey', { exact: true })).toBeVisible();
  await expect(signIn.getByText('Another account')).toHaveCount(0);
  await expect(signIn.getByRole('button', { name: 'Add a passkey' })).toHaveCount(0);
});

test('Account offers to sign in again before adding a passkey with an older session', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  const optionsUrls: string[] = [];
  await page.route('**/auth/passkey/generate-register-options?*', (route) => {
    optionsUrls.push(route.request().url());
    return route.fulfill({ status: 403, json: { code: 'SESSION_NOT_FRESH', message: 'Session is not fresh' } });
  });
  await page.goto('/settings/account');

  const signIn = page.getByRole('region', { name: 'Sign-in' });
  await expect(signIn.getByText('No passkeys yet', { exact: true })).toBeVisible();
  await signIn.getByRole('button', { name: 'Add a passkey' }).click();
  // The API refuses options for any other signed-in account before the passkey prompt opens.
  await expect.poll(() => optionsUrls.map((url) => new URL(url).searchParams.get('context'))).toEqual(['u1']);
  await signIn.getByRole('link', { name: 'Sign in again' }).click();
  await expect(page).toHaveURL(/\/signin\?next=%2Fsettings%2Faccount&reauth=1$/);
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
});

function passkeyListResponse(page: Page) {
  return page.waitForResponse((response) => new URL(response.url()).pathname === '/auth/passkey/list-user-passkeys');
}

async function installVirtualAuthenticator(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
}

test('says that a changed repository list is saved and leads back into the app (#3876)', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true, githubUnavailable: true });
  await page.goto('/connect/github?installation_id=4242&setup_action=update');
  await expect(page.getByRole('heading', { name: 'GitHub updated' })).toBeVisible();
  await expect(page.getByText('Your repositories are saved.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Connect GitHub' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(GAMES_PAGE);
});
