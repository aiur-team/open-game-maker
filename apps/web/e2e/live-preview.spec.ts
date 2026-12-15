import { expect, test, type Page } from '@playwright/test';
import { installAuthRoutes } from './fixtures/auth-routes';
import { installFrameAssetApi } from './support/mock-game-api';
import { gameFrame } from './support/visibility';
import { artifactShot } from './support/artifact-shot';

test.use({ serviceWorkers: 'block' });

async function openLivePreview(page: Page) {
  await installAuthRoutes(page, { signedIn: true });
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/v1/me')
      return route.fulfill({ json: { capability: 'creator', name: 'Visitor', nameSetupRequired: false } });
    if (path === '/api/v1/games/live-resolve/demo/12')
      return route.fulfill({ json: { game: { id: 'g_demo', slug: 'demo', title: 'Demo' } } });
    if (path === '/api/v1/games/g_demo/live/12')
      return route.fulfill({
        json: {
          gameId: 'g_demo',
          version: '22222222-2222-2222-2222-222222222222',
          design: { rev: 0, doc: { schemaVersion: 1, globals: {}, entities: {} } },
        },
      });
    return route.fulfill({ status: 404, json: { error: 'not_mocked' } });
  });
  await installFrameAssetApi(page);
  await page.goto('/live/demo/12?scenario=yard');
}

test('opens the signed-in ticket workspace in an isolated frame at the requested scenario', async ({ page }) => {
  await openLivePreview(page);
  const frame = page.locator('iframe[title="Game"]');
  await expect(frame).toHaveAttribute('sandbox', 'allow-scripts allow-pointer-lock');
  await expect(frame).not.toHaveAttribute('src');
  await expect
    .poll(() => {
      const game = gameFrame(page);
      if (!game) return false;
      const url = new URL(game.url());
      return (
        url.pathname === '/frame-bootstrap/g_demo/22222222-2222-2222-2222-222222222222/index.html' &&
        url.searchParams.get('scenario') === 'yard'
      );
    })
    .toBe(true);
  await expect(page.frameLocator('iframe[title="Game"]').getByText('Bridge fixture')).toBeVisible();
});

test('phone players can tap Menu in a live review build', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'requires a touch-enabled phone');
  await page.setViewportSize({ width: 390, height: 844 });
  await openLivePreview(page);

  await applyStandalonePlayStyles(page);
  await expect(page.locator('html')).toHaveCSS('overflow', 'hidden');
  await expect(page.locator('body')).toHaveCSS('position', 'fixed');

  await expect
    .poll(() => gameFrame(page)?.evaluate(() => (window as Window & { __fixture?: { mode: string } }).__fixture?.mode))
    .toBe('play');
  const menu = page.getByRole('button', { name: 'Menu', exact: true });
  await expect(menu).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => document.elementFromPoint(window.innerWidth / 4, 8)?.tagName))
    .toBe('IFRAME');
  await artifactShot(page, { path: testInfo.outputPath('play-390x844.png') });
  await menu.tap();
  await expect(page.getByRole('dialog', { name: 'Paused' })).toBeVisible();
});

async function applyStandalonePlayStyles(page: Page): Promise<void> {
  // Desktop browser engines can't enter iOS Home Screen mode. Apply the shipped rules under those two conditions
  // so this test exercises their real selectors and declarations against the live preview route.
  const content = await page.evaluate(() => {
    return Array.from(document.styleSheets)
      .filter((sheet) => !sheet.href || new URL(sheet.href).origin === location.origin)
      .flatMap((sheet) => Array.from(sheet.cssRules))
      .flatMap((rule) =>
        rule instanceof CSSSupportsRule && rule.conditionText.includes('-webkit-touch-callout')
          ? Array.from(rule.cssRules)
          : [],
      )
      .flatMap((rule) =>
        rule instanceof CSSMediaRule && rule.conditionText.replace(/\s/g, '') === '(display-mode:standalone)'
          ? Array.from(rule.cssRules, (style) => style.cssText)
          : [],
      )
      .join('\n');
  });
  await page.addStyleTag({ content });
}
