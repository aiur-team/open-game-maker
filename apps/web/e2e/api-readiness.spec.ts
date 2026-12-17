import { expect, test } from '@playwright/test';

// eslint-disable-next-line no-restricted-properties -- follows the Vite proxy's test port.
const apiOrigin = `http://127.0.0.1:${process.env.OGM_API_PORT ?? '8787'}`;

test('the web proxy has a ready local API', async ({ request }) => {
  const health = await request.get(`${apiOrigin}/healthz`);
  expect(health.ok()).toBe(true);
  expect(await health.json()).toMatchObject({ ok: true, service: 'api' });
  expect((await request.get('/api/v1/me')).status()).toBe(401);
});
