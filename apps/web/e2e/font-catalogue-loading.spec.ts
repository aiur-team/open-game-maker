import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installNewRoutes } from './fixtures/new-routes';

test('loads font previews as their rows enter view', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    return url.hostname === '127.0.0.1' ? route.continue() : route.abort();
  });
  await page.route('**/api/**', (route) => route.fulfill({ status: 404, json: {} }));
  await installAuthRoutes(page, { signedIn: true, github: 'kim' });
  await installNewRoutes(page);
  const fredoka = readFileSync(new URL('../design-parity/fonts/Fredoka.ttf', import.meta.url));
  const nunito = readFileSync(new URL('../design-parity/fonts/Nunito.ttf', import.meta.url));
  let releaseFirstFont!: () => void;
  const firstFontReady = new Promise<void>((resolve) => (releaseFirstFont = resolve));
  const requested = new Set<string>();
  const pages = new Set<number>();
  await page.route('**/api/catalog/assets/*/media/source', async (route) => {
    const path = new URL(route.request().url()).pathname;
    requested.add(path);
    if (path.endsWith('/font-0000/media/source')) {
      await firstFontReady;
      return route.fulfill({ contentType: 'font/ttf', body: fredoka });
    }
    if (path.endsWith('/font-0001/media/source')) return route.fulfill({ contentType: 'font/ttf', body: nunito });
    if (path.endsWith('/font-0120/media/source')) return route.fulfill({ contentType: 'font/ttf', body: fredoka });
    return route.fulfill({ status: 404 });
  });
  await page.route('**/api/catalog/assets?kind=font&*', (route) => {
    const offset = Number(new URL(route.request().url()).searchParams.get('cursor') ?? 0);
    pages.add(offset);
    const assets = Array.from({ length: 100 }, (_, index) => {
      const number = String(offset + index).padStart(4, '0');
      const id = `font-${number}`;
      return {
        id,
        title: `Font ${number}`,
        pack: { id: 'fixture', title: 'Fixture' },
        license: 'OFL-1.1',
        rights: { uses: ['in-game'] },
        font: { family: `{Font ${number}}`, style: 'Regular', weight: 400, categories: ['display'] },
        previews: { source: `/api/catalog/assets/${id}/media/source` },
      };
    });
    return route.fulfill({ json: { assets, nextCursor: offset < 1500 ? String(offset + 100) : null } });
  });
  await page.goto('/new?step=fonts');
  const picker = page.getByRole('region', { name: 'Game text font' });
  await expect(picker.getByRole('button', { name: 'Font 0000', exact: true })).toBeVisible({ timeout: 45_000 });
  await expect.poll(() => requested.has('/api/catalog/assets/font-0000/media/source'), { timeout: 20_000 }).toBe(true);
  const first = picker.getByRole('button', { name: 'Font 0000', exact: true }).locator('.smp');
  const second = picker.getByRole('button', { name: 'Font 0001', exact: true }).locator('.smp');
  const unavailable = picker.getByRole('button', { name: 'Font 0002', exact: true });
  try {
    await expect(first).toHaveText('Quest updated');
    await expect(first).not.toHaveCSS('font-family', /ogm-preview/);
    await expect(second).toHaveCSS('font-family', /ogm-preview/, { timeout: 20_000 });
    await expect(unavailable.locator('.smp')).toHaveText('No preview', { timeout: 20_000 });
    await expect(unavailable).toHaveAccessibleDescription('Font preview unavailable');
  } finally {
    releaseFirstFont();
  }
  await expect(first).toHaveCSS('font-family', /ogm-preview/, { timeout: 20_000 });
  const renderedWidths = await fontPreviewWidths(page);
  expect(renderedWidths.actual[0]).toBeCloseTo(renderedWidths.expected[0]!, 3);
  expect(renderedWidths.actual[1]).toBeCloseTo(renderedWidths.expected[1]!, 3);
  expect(Math.abs(renderedWidths.actual[0]! - renderedWidths.actual[1]!)).toBeGreaterThan(1);
  await expect.poll(() => pages.size, { timeout: 20_000 }).toBe(16);
  await page.waitForTimeout(1_000);
  expect(requested.size).toBeLessThan(100);
  expect(requested.has('/api/catalog/assets/font-0120/media/source')).toBe(false);
  const list = picker.locator('.fonts');
  expect(await page.locator('.ngf-body').evaluate((body) => body.scrollHeight > body.clientHeight)).toBe(true);
  expect(await picker.locator('.frow').count()).toBeLessThan(100);
  await list.scrollIntoViewIfNeeded();
  for (let pageNumber = 0; pageNumber < 4; pageNumber++) {
    if (await picker.getByRole('button', { name: 'Font 0120', exact: true }).count()) break;
    const prior = await picker.locator('.frow').count();
    await picker.locator('[data-font-more]').scrollIntoViewIfNeeded();
    await expect.poll(() => picker.locator('.frow').count(), { timeout: 20_000 }).toBeGreaterThan(prior);
  }
  await picker.getByRole('button', { name: 'Font 0120', exact: true }).scrollIntoViewIfNeeded();
  await expect.poll(() => requested.has('/api/catalog/assets/font-0120/media/source'), { timeout: 20_000 }).toBe(true);
  await expect(picker.getByRole('button', { name: 'Font 0120', exact: true }).locator('.smp')).toHaveCSS(
    'font-family',
    /ogm-preview/,
    { timeout: 20_000 },
  );
});

test('fills the tiles in view with their own fonts first on a slow connection', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    return url.hostname === '127.0.0.1' ? route.continue() : route.abort();
  });
  await page.route('**/api/**', (route) => route.fulfill({ status: 404, json: {} }));
  await installAuthRoutes(page, { signedIn: true, github: 'kim' });
  await installNewRoutes(page);
  const font = readFileSync(new URL('../design-parity/fonts/Fredoka.ttf', import.meta.url));
  // No font arrives until the test says so, so what is asked for first is what a slow connection carries first.
  const waiting = new Map<string, () => void>();
  await page.route('**/api/catalog/assets/*/media/source', async (route) => {
    const id = new URL(route.request().url()).pathname.split('/')[4]!;
    await new Promise<void>((resolve) => waiting.set(id, resolve));
    await route.fulfill({ contentType: 'font/ttf', body: font });
  });
  await page.route('**/api/catalog/assets?kind=font&*', (route) => {
    const assets = Array.from({ length: 100 }, (_, index) => {
      const id = `font-${String(index).padStart(4, '0')}`;
      return {
        id,
        title: id,
        pack: { id: 'fixture', title: 'Fixture' },
        license: 'OFL-1.1',
        rights: { uses: ['in-game'] },
        font: { family: id, style: 'Regular', weight: 400, categories: ['display'] },
        previews: { source: `/api/catalog/assets/${id}/media/source` },
      };
    });
    return route.fulfill({ json: { assets, nextCursor: null } });
  });
  await page.goto('/new?step=fonts');
  const row = (id: string) => page.getByRole('button', { name: id, exact: true });
  const sample = (id: string) => row(id).locator('.smp');
  await expect(sample('font-0000')).toBeVisible({ timeout: 45_000 });
  await expect(sample('font-0000')).toHaveCSS('color', 'rgba(0, 0, 0, 0)');
  await expect.poll(() => waiting.size).toBeGreaterThan(0);
  await page.waitForTimeout(500);
  expect([...waiting.keys()].sort()).toEqual(['font-0000', 'font-0001', 'font-0002', 'font-0003']);

  await sample('font-0034').evaluate((element) => element.scrollIntoView({ block: 'center' }));
  await expect(sample('font-0034')).toBeInViewport();
  await page.waitForTimeout(500);
  waiting.get('font-0000')!();
  await expect.poll(() => waiting.size).toBe(5);
  const next = [...waiting.keys()][4]!;
  await expect(row(next)).toBeInViewport();
  waiting.get(next)!();
  await expect(sample(next)).toHaveCSS('font-family', /ogm-preview/);
  await expect(sample(next)).not.toHaveCSS('color', 'rgba(0, 0, 0, 0)');
});

async function fontPreviewWidths(page: Page) {
  return page.evaluate(async () => {
    const sources = ['font-0000', 'font-0001'];
    const references = await Promise.all(
      sources.map(async (id, index) => {
        const bytes = await fetch(`/api/catalog/assets/${id}/media/source`).then((response) => response.arrayBuffer());
        const face = await new FontFace(`reference-${index}`, bytes).load();
        document.fonts.add(face);
        return face;
      }),
    );
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d')!;
    const width = (family: string) => {
      context.font = `400 64px ${family}`;
      return context.measureText('Quest updated').width;
    };
    const samples = [...document.querySelectorAll('[aria-label="Game text font"] .smp')].slice(0, 2);
    const actual = samples.map((sample) => width(getComputedStyle(sample).fontFamily));
    const expected = references.map((face) => width(`"${face.family}"`));
    references.forEach((face) => document.fonts.delete(face));
    return { actual, expected };
  });
}
