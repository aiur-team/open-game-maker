import { expect, test } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installFrameAssetApi } from './support/mock-game-api';
import { bridgeOrigin } from './support/visibility';
import {
  bootstrapPreviewHtml,
  PREVIEW_BOOTSTRAP,
  PREVIEW_BOOTSTRAP_FILE,
} from '../../../services/games-host/src/preview-bootstrap';

const gameId = 'g_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e01';
const first = 'preview-11111111-1111-4111-8111-111111111111';
const second = 'preview-22222222-2222-4222-8222-222222222222';

test('plays a preview, sends a verdict and shows a newer push', async ({ page }, testInfo) => {
  let buildId: string | null = first;
  let answer: unknown;
  let choice: unknown;
  let commandOpen = true;
  let gameScript = '';
  await installAuthRoutes(page, { signedIn: true });
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    const json = (body: unknown) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
    if (path === `/api/v1/games/${gameId}/review-play-check`) return json({ state: 'pass' });
    if (path === '/api/v1/notifications/stream')
      return route.fulfill({ contentType: 'text/event-stream', body: 'retry: 60000\n\n' });
    if (path === '/api/v1/me') return json({ user: { id: 'u1' }, platformRole: 'none', capability: 'creator' });
    if (path === '/api/v1/games/resolve/blobs')
      return json({
        game: {
          id: gameId,
          title: 'Blobs',
          slug: 'blobs',
          ownerId: 'u1',
          repo: null,
          createdAt: '2026-11-07T17:00:00.000Z',
        },
      });
    if (path === `/api/v1/games/${gameId}/commands`)
      return json({
        commands: commandOpen
          ? [
              {
                job_id: null,
                ticket: '43',
                title: 'Pick a look',
                command_id: 'c1',
                decision_id: 'd1',
                version: 1,
                question: 'Which look?',
                options: [
                  { id: 'red', label: 'Red' },
                  { id: 'blue', label: 'Blue' },
                ],
                blocking: false,
                opened_at: '2026-11-13T00:00:00.000Z',
                review_number: 1,
              },
            ]
          : [],
      });
    if (path === `/api/v1/games/${gameId}/review-drafts`) return json({ drafts: [] });
    if (path === `/api/v1/games/${gameId}/review-rounds`) return json({ rounds: [] });
    if (path === `/api/v1/games/${gameId}/previews`)
      return json({
        previews: buildId ? [{ ticket: '42', buildId, createdAt: '2026-11-13T00:00:00.000Z' }] : [],
      });
    if (path.endsWith('/previews/42/design'))
      return json({ rev: 0, doc: { schemaVersion: 1, globals: {}, entities: {} } });
    if (path.endsWith('/previews/42/answer')) {
      answer = route.request().postDataJSON();
      buildId = null;
      return json({ status: 'answered' });
    }
    if (path.endsWith('/commands/d1/answer')) {
      choice = route.request().postDataJSON();
      commandOpen = false;
      return json({ status: 'answered' });
    }
    return json({});
  });
  await installFrameAssetApi(page);
  await page.route('**/api/v1/artifacts/preview-bytes/**/index.html*', async (route) => {
    const upstream = await route.fetch({ url: `${bridgeOrigin}/g/${gameId}/${buildId}/index.html` });
    const appOrigin = new URL(route.request().url()).origin;
    const html = (await upstream.text())
      .replace('new URL(document.referrer).origin', JSON.stringify(appOrigin))
      .replace(/<script type="module">([\s\S]*?)<\/script>/u, (_match, script: string) => {
        gameScript = script.replace(
          'const HOST_ORIGIN',
          "try { await caches.open('old-sdk-cache'); document.body.dataset.cache = 'open'; } catch { document.body.dataset.cache = 'blocked'; }\n      document.body.dataset.locks = typeof navigator.locks;\n      try { await fetch.call({}, 'data:text/plain,ok'); document.body.dataset.fetch = 'bound'; } catch { document.body.dataset.fetch = 'failed'; }\n      const HOST_ORIGIN",
        );
        return '<script type="module" src="./bridge.js"></script>';
      });
    return route.fulfill({
      contentType: 'application/octet-stream',
      headers: { 'x-ogm-asset-content-type': 'text/html', 'x-ogm-transformed-integrity': 'identity' },
      body: bootstrapPreviewHtml(html),
    });
  });
  await page.route('**/api/v1/artifacts/preview-bytes/**/bridge.js', (route) =>
    route.fulfill({
      contentType: 'application/octet-stream',
      headers: { 'x-ogm-asset-content-type': 'text/javascript', 'x-ogm-transformed-integrity': 'identity' },
      body: gameScript,
    }),
  );
  await page.route(`**/api/v1/artifacts/preview-bytes/**/${PREVIEW_BOOTSTRAP_FILE}`, (route) =>
    route.fulfill({
      contentType: 'application/octet-stream',
      headers: { 'x-ogm-asset-content-type': 'text/javascript', 'x-ogm-transformed-integrity': 'identity' },
      body: PREVIEW_BOOTSTRAP,
    }),
  );
  await page.clock.install();
  await page.goto('/blobs/review');
  const card = page.getByRole('region', { name: 'Preview for ticket 42' });
  await expect(card).toBeVisible();
  await expect(card.locator('iframe')).toBeVisible();
  await expect(page.frameLocator('iframe').getByText('Bridge fixture')).toBeVisible();
  await expect(page.frameLocator('iframe').locator('body')).toHaveAttribute('data-cache', 'blocked');
  await expect(page.frameLocator('iframe').locator('body')).toHaveAttribute('data-locks', 'undefined');
  await expect(page.frameLocator('iframe').locator('body')).toHaveAttribute('data-fetch', 'bound');
  await expect
    .poll(() =>
      page
        .frameLocator('iframe')
        .locator('body')
        .evaluate(() => (window as unknown as { __fixture?: { applies: unknown[] } }).__fixture?.applies.length ?? 0),
    )
    .toBeGreaterThan(0);
  const still = testInfo.outputPath('preview-review.png');
  await page.screenshot({ path: still });
  await testInfo.attach('preview-review', { path: still, contentType: 'image/png' });
  await card.getByLabel('Note (optional)').fill('  The jump feels good  ');
  await card.getByRole('button', { name: 'Looks right' }).click();
  await expect(card).toHaveCount(0);
  expect(answer).toEqual({ buildId: first, verdict: 'looks right', note: '  The jump feels good  ', reReview: false });
  buildId = second;
  // Previews poll every 30 s while awake (#3002): run the page clock to the next poll instead of waiting for it.
  await page.clock.fastForward(30_000);
  await expect(card).toBeVisible();
  await expect(card.locator('iframe')).not.toHaveAttribute('src');
  await expect
    .poll(() => page.frames().some((frame) => frame.url().includes(`/frame-bootstrap/${gameId}/${second}/index.html`)))
    .toBe(true);
  await page.getByRole('button', { name: 'Choose B: Blue' }).click();
  await expect.poll(() => choice).toEqual({ option_id: 'blue', version: 1 });
  await expect(page.getByRole('button', { name: 'Choose B: Blue' })).toHaveCount(0);
});
