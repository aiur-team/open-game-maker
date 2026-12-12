import { expect, test } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';

const payload = 'AQJzY29yZS1jbGFpbQ';
const scoreLink = `/s#${payload}`;
const claimApi = '**/api/v1/me/score-claims';
const score = {
  gameId: 'g_dot_chase',
  gameTitle: 'Dot Chase',
  coverUrl: '/proto/art/goblin-play.webp',
  value: 48210,
  playerName: 'Kim',
  at: '2026-12-12T08:12:00.000Z',
};
const device = { known: true, name: 'Miyoo Mini' };

test('previews the score and only saves after Claim', async ({ page }, testInfo) => {
  await installAuthRoutes(page, { signedIn: true });
  const requests: unknown[] = [];
  const requestPaths: string[] = [];
  page.on('request', (request) => {
    const { pathname, search } = new URL(request.url());
    requestPaths.push(`${pathname}${search}`);
  });
  await page.route(claimApi, (route) => {
    const body = route.request().postDataJSON();
    requests.push(body);
    return route.fulfill({ json: { score, device, results: [{ status: 'accepted', id: 'record-1' }] } });
  });

  await page.goto(scoreLink);
  await expect(page.getByRole('heading', { name: 'Claim a score' })).toBeVisible();
  await expect(page.getByText('Dot Chase')).toBeVisible();
  await expect(page.getByText('48,210')).toBeVisible();
  const claim = page.getByRole('button', { name: 'Claim', exact: true });
  await expect(claim).toBeVisible();
  expect(requests).toEqual([{ payload, preview: true }]);

  if (testInfo.project.use.hasTouch) {
    await claim.tap();
  } else {
    await page.keyboard.press('Tab');
    await expect(claim).toBeFocused();
    await page.keyboard.press('Enter');
  }
  await expect(page.getByRole('img', { name: 'Claimed' })).toBeVisible();
  const scores = page.getByRole('link', { name: 'Scores', exact: true });
  await expect(scores).toBeFocused();
  await expect(scores).toHaveAttribute('href', '/all?spotlight=g_dot_chase');
  expect(requests).toEqual([{ payload, preview: true }, { payload }]);
  expect(requestPaths.every((path) => !path.includes(payload))).toBe(true);
});

test('shows an already-saved score without another claim', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  const requests: unknown[] = [];
  await page.route(claimApi, (route) => {
    requests.push(route.request().postDataJSON());
    return route.fulfill({ json: { score, device, results: [{ status: 'duplicate', id: 'record-1' }] } });
  });

  await page.goto(scoreLink);
  await expect(page.getByRole('img', { name: 'Claimed' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Claim', exact: true })).toHaveCount(0);
  expect(requests).toEqual([{ payload, preview: true }]);
});

test('resumes a sign-in callback in another tab without passing the signed value in the URL', async ({
  page,
  context,
}) => {
  await installAuthRoutes(page);
  const requests: unknown[] = [];
  await page.route(claimApi, (route) => {
    requests.push(route.request().postDataJSON());
    return route.fulfill({ json: { score, device, results: [{ status: 'accepted', id: 'record-1' }] } });
  });

  await page.goto(scoreLink);
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  const callback = new URL(page.url()).searchParams.get('next');
  expect(callback).toMatch(/^\/s\?pending=[0-9a-f-]{36}$/);
  expect(page.url()).not.toContain(payload);
  expect(requests).toEqual([]);

  const signedIn = await context.newPage();
  await installAuthRoutes(signedIn, { signedIn: true });
  await signedIn.route(claimApi, (route) => {
    requests.push(route.request().postDataJSON());
    return route.fulfill({ json: { score, device, results: [{ status: 'accepted', id: 'record-1' }] } });
  });
  await signedIn.goto(callback!);
  await expect(signedIn.getByRole('button', { name: 'Claim', exact: true })).toBeVisible();
  await expect(signedIn).toHaveURL((url) => `${url.pathname}${url.hash}` === scoreLink);
  expect(requests).toEqual([{ payload, preview: true }]);
  expect(
    await signedIn.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('ogm.pendingScoreClaim.'))),
  ).toEqual([]);
});
