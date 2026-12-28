import { expect, test, type Page } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { mockGamesRoutes } from './fixtures/games-routes';
import { installGameApi } from './support/mock-game-api';

test.use({ serviceWorkers: 'block' });

// A page load boots the whole app; on a busy CI runner its first render can take longer than the default (#3469).
const APP_BOOT = { timeout: 30_000 };

/** Nobody says who is signed in until the returned function is called. */
async function startGap(page: Page): Promise<() => void> {
  let away = true;
  await page.route('**/auth/get-session', (route) => (away ? route.abort() : route.fallback()));
  return () => (away = false);
}

/** The page and the code it has loaded, as far as the device could not open them without the network yet. */
const notStored = (page: Page, address: string) =>
  page.evaluate(async (address) => {
    const loaded = performance.getEntriesByType('resource').map(({ name }) => name);
    const files = [address, ...loaded.filter((name) => /\/assets\/.+\.(js|css)$/.test(new URL(name).pathname))];
    const stored = await Promise.all(files.map((file) => caches.match(file, { ignoreVary: true })));
    return files.filter((_, index) => !stored[index]);
  }, address);

for (const { what, address, place } of [
  // On a wide screen the games open the spotlight by themselves, which adds it to the address.
  { what: 'their games', address: '/all', place: /\/all(\?spotlight=|$)/ },
  { what: 'an invite', address: '/join/1234', place: /\/g\/game$/ },
  { what: 'a game’s link', address: '/play/goblin-cellar', place: /\/g\/game\?mode=play$/ },
]) {
  test(`a signed-in person who opens ${what} without a connection waits there, not at the sign-in page`, async ({
    page,
  }) => {
    await installGameApi(page);
    if (address === '/all') await mockGamesRoutes(page);
    await installAuthRoutes(page, { signedIn: true });
    await page.route('**/api/v1/join/1234', (route) => route.fulfill({ json: { kind: 'play', gameId: 'game' } }));
    await page.route('**/api/v1/games/resolve/goblin-cellar', (route) =>
      route.fulfill({ json: { game: { id: 'game', slug: 'goblin-cellar', title: 'Goblin Cellar' } } }),
    );
    const visited: string[] = [];
    page.on('framenavigated', (frame) => frame === page.mainFrame() && visited.push(frame.url()));
    const connectionIsBack = await startGap(page);

    await page.goto(address);
    const message = page.getByRole('alert');
    await expect(message).toContainText('Could not load your account.', APP_BOOT);
    await expect(message.getByRole('button', { name: 'Try again' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Menu', exact: true })).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`${address}$`));
    await page.evaluate(() => Object.assign(window, { sameVisit: true }));

    // It asks again by itself: nobody touches the page.
    connectionIsBack();
    await expect(message).toHaveCount(0);
    await expect(page).toHaveURL(place, APP_BOOT);
    await expect(page.getByRole('button', { name: 'Menu', exact: true })).toBeVisible(APP_BOOT);
    expect(await page.evaluate(() => 'sameVisit' in window)).toBe(true);
    expect(visited.filter((url) => url.includes('/signin'))).toEqual([]);
  });
}

test('a new friend with an emailed invite is told when the server stays silent, and then gets the sign-in page', async ({
  page,
}) => {
  await installAuthRoutes(page, { signedIn: false });
  // The page itself comes, but the question who is signed in stays open.
  let silent = true;
  await page.route('**/auth/get-session', (route) => (silent ? undefined : route.fallback()));
  await page.goto('/welcome?invite=invite-1');
  const message = page.getByRole('alert');
  await expect(message).toContainText('Could not load your account.', APP_BOOT);
  await expect(message.getByRole('button', { name: 'Try again' })).toBeVisible();
  await expect(page).toHaveURL(/\/welcome\?invite=invite-1$/);

  // It asks again by itself: nobody touches the page.
  silent = false;
  await expect(page.getByRole('button', { name: 'Join', exact: true })).toBeVisible(APP_BOOT);
  await expect(page).toHaveURL(/\/signin\?next=%2Fwelcome%3Finvite%3Dinvite-1$/);
  await expect(message).toHaveCount(0);
});

test.describe('with the app stored on the device', () => {
  test.use({ serviceWorkers: 'allow' });

  test('a signed-in person who opens the app offline is told so, and gets their games once there is a connection', async ({
    page,
    context,
  }) => {
    await installAuthRoutes(page, { signedIn: true });
    await mockGamesRoutes(page);
    const menu = page.getByRole('button', { name: 'Menu', exact: true });
    // The first visit brings the service worker. The next ones store the app, in the background. Not by a reload: the
    // address may have a spotlight by then, and only the address that was asked for is stored.
    await page.goto('/all');
    await expect(menu).toBeVisible(APP_BOOT);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await expect(async () => {
      await page.goto('/all');
      await expect(menu).toBeVisible(APP_BOOT);
      expect(await notStored(page, '/all')).toEqual([]);
    }).toPass({ timeout: 90_000 });
    const visited: string[] = [];
    page.on('framenavigated', (frame) => frame === page.mainFrame() && visited.push(frame.url()));

    const connectionIsBack = await startGap(page);
    await context.setOffline(true);
    await page.goto('/all');
    const message = page.getByRole('alert');
    await expect(message).toContainText('No internet connection.', APP_BOOT);
    await expect(page.getByRole('button', { name: 'Send sign-in link' })).toHaveCount(0);
    await page.evaluate(() => Object.assign(window, { sameVisit: true }));

    connectionIsBack();
    await context.setOffline(false);
    await expect(message).toHaveCount(0);
    await expect(menu).toBeVisible(APP_BOOT);
    expect(await page.evaluate(() => 'sameVisit' in window)).toBe(true);
    expect(visited.filter((url) => url.includes('/signin'))).toEqual([]);
  });
});

test('the phone menu shows its close buttons while Activity is open', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/all');
  await page.getByRole('button', { name: 'Menu', exact: true }).click(APP_BOOT);
  const menu = page.getByRole('dialog', { name: 'Menu' });
  await menu.getByRole('button', { name: /^Activity/ }).click();
  await expect(menu.getByRole('region', { name: 'Activity' })).toBeVisible();
  for (const width of [375, 390, 430, 844]) {
    await page.setViewportSize({ width, height: 844 });
    await expect
      .poll(() => menu.evaluate((sheet) => sheet.scrollWidth - sheet.clientWidth), { message: `at ${width} px` })
      .toBe(0);
  }
});
