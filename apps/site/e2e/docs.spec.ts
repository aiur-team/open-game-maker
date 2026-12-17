import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const TYPES: Record<string, string> = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' };
let server: Server;
let origin: string;
test.beforeAll(async () => {
  server = createServer((request, response) => {
    let path = join(dist, decodeURIComponent(new URL(request.url ?? '/', 'http://x').pathname));
    if (existsSync(path) && statSync(path).isDirectory()) path = join(path, 'index.html');
    if (!existsSync(path)) return void response.writeHead(404).end();
    response
      .writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' })
      .end(readFileSync(path));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
test.afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

test('switches audiences, remembers the choice and navigates on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${origin}/`);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Docs', exact: true }).click();
  await expect(page).toHaveURL(/\/docs\/$/);
  await page.getByRole('button', { name: 'Agent', exact: true }).click();
  await expect(page).toHaveURL(/\/docs\/agent\/$/);
  await page.goto(`${origin}/docs`);
  await expect(page).toHaveURL(/\/docs\/agent\/$/);
  await page.getByLabel('Browse docs').selectOption({ label: 'Skills' });
  await expect(page.getByRole('heading', { level: 1, name: 'Skills' })).toBeVisible();
  await page.getByRole('button', { name: 'Human', exact: true }).click();
  await expect(page).toHaveURL(/\/docs\/tools\/$/);
  await page.getByRole('button', { name: 'Agent', exact: true }).click();
  await expect(page).toHaveURL(/\/docs\/agent\/skills\/$/);
  await page.getByRole('button', { name: 'Human', exact: true }).click();
  await page.getByLabel('Browse docs').selectOption({ label: 'Create a game' });
  await expect(page.getByRole('heading', { level: 1, name: 'Create a game' })).toBeVisible();
});

test('jumps to a generated command group on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${origin}/docs/agent/cli/`);
  await page.getByRole('link', { name: 'scene', exact: true }).click();
  await expect(page).toHaveURL(/#scene$/);
  await expect(page.getByRole('heading', { name: 'scene', exact: true })).toBeInViewport();
});

test('the toggle opens the same topic in the other audience on desktop', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.goto(`${origin}/docs/reviews/`);
  await page.getByRole('button', { name: 'Agent', exact: true }).click();
  await expect(page).toHaveURL(/\/docs\/agent\/reviews\/$/);
  await page
    .getByRole('navigation', { name: 'Agent documentation' })
    .getByRole('link', { name: 'CLI reference' })
    .click();
  await expect(page.locator('h3', { hasText: 'gm scene pull' })).toBeVisible();
});
