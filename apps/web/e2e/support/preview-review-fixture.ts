import type { Page } from '@playwright/test';
import { authenticatedJson, installAuthRoutes } from '../fixtures/auth-routes';
import { installFrameAssetApi } from './mock-game-api';
import { bridgeOrigin } from './visibility';
import {
  bootstrapPreviewHtml,
  PREVIEW_BOOTSTRAP,
  PREVIEW_BOOTSTRAP_FILE,
} from '../../../../services/games-host/src/preview-bootstrap';

export const gameId = 'g_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e01';
export const first = 'preview-11111111-1111-4111-8111-111111111111';
export const second = 'preview-22222222-2222-4222-8222-222222222222';

export async function installPreviewReview(page: Page) {
  const state = { buildId: first as string | null, answer: undefined as unknown, choice: undefined as unknown };
  let commandOpen = true;
  let gameScript = '';
  await installAuthRoutes(page, { signedIn: true });
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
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
        previews: state.buildId
          ? [{ ticket: '42', buildId: state.buildId, createdAt: '2026-11-13T00:00:00.000Z' }]
          : [],
      });
    if (path.endsWith('/previews/42/design'))
      return json({ rev: 0, doc: { schemaVersion: 1, globals: {}, entities: {} } });
    if (path.endsWith('/previews/42/answer')) {
      state.answer = route.request().postDataJSON();
      state.buildId = null;
      return authenticatedJson(route, { status: 'answered' });
    }
    if (path.endsWith('/commands/d1/answer')) {
      state.choice = route.request().postDataJSON();
      commandOpen = false;
      return authenticatedJson(route, { status: 'answered' });
    }
    return json({});
  });
  await installFrameAssetApi(page);
  await page.route('**/api/v1/artifacts/preview-bytes/**/index.html*', async (route) => {
    const upstream = await route.fetch({ url: `${bridgeOrigin}/g/${gameId}/${state.buildId}/index.html` });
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
  for (const [file, body] of [
    ['bridge.js', () => gameScript],
    [PREVIEW_BOOTSTRAP_FILE, () => PREVIEW_BOOTSTRAP],
  ] as const)
    await page.route(`**/api/v1/artifacts/preview-bytes/**/${file}`, (route) =>
      route.fulfill({
        contentType: 'application/octet-stream',
        headers: { 'x-ogm-asset-content-type': 'text/javascript', 'x-ogm-transformed-integrity': 'identity' },
        body: body(),
      }),
    );
  return state;
}
