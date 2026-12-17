import { expect, test, type Page, type Route } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { job, jobId, message } from './support/build-chat-fixtures';
import { buildId, installGameApi } from './support/mock-game-api';
import { bridgeOrigin } from './support/visibility';

/* Board EditorUiLibrary.dc.html (ticket 1476): gallery, loading, error and no-library states of the editor's UI pick. */
test.use({ serviceWorkers: 'block' });

const gallery = 'ui-library/States.dc.html';
const galleryHtml =
  '<!doctype html><link rel="stylesheet" href="gallery.css"><main><h1>Goblin Cellar UI</h1><button class="chip">Start</button></main>';

async function openEditor(page: Page, options: { library: boolean }) {
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page);
  if (options.library) {
    await page.route('**/api/v1/games/game', (route) =>
      route.request().method() === 'GET'
        ? route.fulfill({
            json: {
              ...{ id: 'game', ownerId: 'u1', title: 'Goblin Cellar', canEdit: true },
              ...{ visibility: 'private', repoVisibility: 'private', uiLibrary: gallery, uiLibraryBuildId: buildId },
            },
          })
        : route.fallback(),
    );
  }
  await page.route(`**/api/v1/games/game/builds/${buildId}/design`, async (route) => {
    const fixture = await route.fetch({ url: `${bridgeOrigin}/g/game/${buildId}/design/design.json` });
    await route.fulfill({ json: { rev: 4, buildId, doc: await fixture.json() } });
  });
  await page.route(`**/api/v1/artifacts/bytes/game/${buildId}/manifest.json`, async (route) => {
    const fixture = await route.fetch({ url: `${bridgeOrigin}/g/game/${buildId}/manifest.json` });
    const editorPanels = [
      { id: 'map', controls: [] },
      { id: 'audio', controls: [] },
    ];
    await asset(route, JSON.stringify({ ...(await fixture.json()), editorPanels }), 'application/json');
  });
  await page.route(`**/api/v1/artifacts/bytes/game/${buildId}/ui-library/**`, (route) => {
    const css = route.request().url().endsWith('/gallery.css');
    return asset(route, css ? '.chip { color: rgb(255, 191, 50); }' : galleryHtml, css ? 'text/css' : 'text/html');
  });
  await page.goto('/g/game?mode=edit&test');
  await expect(page.getByRole('navigation', { name: 'Editor panels' })).toBeVisible();
}

function asset(route: Route, body: string, type: string) {
  return route.fulfill({
    status: 200,
    headers: {
      'content-type': 'application/octet-stream',
      'x-ogm-asset-content-type': type,
      'x-ogm-transformed-integrity': 'identity',
      'cache-control': 'no-store',
    },
    body,
  });
}

const galleryBootstrap = (url: URL) =>
  url.pathname.startsWith('/frame-bootstrap/') && url.searchParams.get('uiLibrary') === gallery;
const pickNames = (page: Page) =>
  page
    .getByRole('navigation', { name: 'Editor panels' })
    .getByRole('button')
    .evaluateAll((buttons) => buttons.map((button) => button.getAttribute('aria-label')));

test('gallery: the UI pick opens the build gallery, scrollable inside the panel', async ({ page }) => {
  await openEditor(page, { library: true });
  expect(await pickNames(page)).toEqual(['Map', 'UI', 'Audio', 'Chat']);
  /* The board's bar: Back, then the Play/Edit toggle on the left, Menu on the right; no pencil orb, no Replay. */
  const back = (await page.getByRole('button', { name: 'Games', exact: true }).boundingBox())!;
  const mode = (await page.getByRole('group', { name: 'Mode', exact: true }).boundingBox())!;
  const menu = (await page.getByRole('button', { name: 'Menu', exact: true }).boundingBox())!;
  expect(back.x).toBeLessThan(mode.x);
  expect(mode.x + mode.width).toBeLessThan(menu.x);
  expect(mode.x).toBeLessThan(page.viewportSize()!.width / 2);
  await expect(page.getByLabel('Game editor')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Replay', exact: true })).toHaveCount(0);
  /* #3329: with no panel open the board keeps its "Ask for a change" composer; an open panel takes its place. */
  const composer = page.getByRole('textbox', { name: 'Ask for a change' });
  await expect(composer).toBeVisible();
  await page.getByRole('button', { name: 'UI', exact: true }).click();
  const panel = page.getByRole('region', { name: 'UI', exact: true });
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Save as default' })).toHaveCount(0);
  await expect(composer).toBeHidden();
  const viewport = panel.getByLabel('UI component gallery, scroll to browse');
  await expect(viewport).toBeVisible();
  const frame = page.frameLocator('iframe[title="Goblin Cellar UI component gallery"]');
  await expect(frame.getByRole('heading', { name: 'Goblin Cellar UI' })).toBeVisible();
  await expect(frame.getByRole('button', { name: 'Start' })).toHaveCSS('color', 'rgb(255, 191, 50)');
  const scroll = await viewport.evaluate((element) => {
    element.scrollTop = 200;
    element.scrollLeft = 200;
    return { top: element.scrollTop, left: element.scrollLeft };
  });
  expect(scroll.top).toBeGreaterThan(0);
  expect(scroll.left).toBeGreaterThan(0);
  await panel.getByRole('button', { name: 'Collapse panel' }).click();
  await expect(panel).toHaveCount(0);
  await expect(composer).toBeVisible();
});

test('loading: the panel shows the loading placeholder until the gallery connects', async ({ page }) => {
  await page.route(`${bridgeOrigin}/frame-bootstrap/**`, (route) =>
    galleryBootstrap(new URL(route.request().url())) ? undefined : route.fallback(),
  );
  await openEditor(page, { library: true });
  await page.getByRole('button', { name: 'UI', exact: true }).click();
  const panel = page.getByRole('region', { name: 'UI', exact: true });
  await expect(panel.getByRole('status')).toHaveText('Loading UI…');
  await expect(panel.getByLabel('UI component gallery, scroll to browse')).toBeHidden();
});

test('error: a failed gallery offers Try again, which reloads it and returns focus to the pick', async ({ page }) => {
  test.slow(); // the asset handshake gives up after its 10 s timeout
  let fail = true;
  await page.route(`${bridgeOrigin}/frame-bootstrap/**`, (route) =>
    fail && galleryBootstrap(new URL(route.request().url()))
      ? route.fulfill({ status: 403, body: 'Forbidden' })
      : route.fallback(),
  );
  await openEditor(page, { library: true });
  await page.getByRole('button', { name: 'UI', exact: true }).click();
  const panel = page.getByRole('region', { name: 'UI', exact: true });
  await expect(panel.getByRole('alert')).toHaveText(/Could not load the UI library\./u, { timeout: 20_000 });
  fail = false;
  await panel.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('button', { name: 'UI', exact: true })).toBeFocused();
  const frame = page.frameLocator('iframe[title="Goblin Cellar UI component gallery"]');
  await expect(frame.getByRole('heading', { name: 'Goblin Cellar UI' })).toBeVisible();
});

test('no library: the editor rail has no UI pick', async ({ page }) => {
  await openEditor(page, { library: false });
  expect(await pickNames(page)).toEqual(['Map', 'Audio', 'Chat']);
  await expect(page.getByRole('textbox', { name: 'Ask for a change' })).toBeVisible();
});

test('composer: Ask for a change sends an edit request and opens the conversation', async ({ page }) => {
  await openEditor(page, { library: false });
  /* Registered after installGameApi, so these win over its catch-all. */
  const created: unknown[] = [];
  const editJob = { ...job, gameId: 'game' };
  await page.route('**/api/v1/jobs', (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    created.push(route.request().postDataJSON());
    return route.fulfill({
      status: 201,
      json: { jobId, state: 'admitted', reservation: job.reservation, slot: 'edit' },
    });
  });
  await page.route('**/api/v1/jobs?gameId=*', (route) =>
    route.fulfill({ json: { jobs: created.length ? [editJob] : [] } }),
  );
  await page.route('**/api/v1/jobs/*/chat*', (route) => {
    const sent = message('m_1', 'text', {
      actor: 'creator',
      text: 'Make the goblins faster',
      at: new Date().toISOString(),
    });
    return route.fulfill({
      contentType: 'text/event-stream',
      body: `id: 1\nevent: message\ndata: ${JSON.stringify(sent)}\n\n`,
    });
  });
  /* The editor opens with Edit pressed, as on the board. */
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const composer = page.getByRole('textbox', { name: 'Ask for a change' });
  await composer.fill('Make the goblins faster');
  await composer.press('Enter');
  await expect.poll(() => created).toEqual([expect.objectContaining({ gameId: 'game', branchId: 'main' })]);
  await expect(page.locator('#edit-chat')).not.toHaveClass(/library-composer/u);
  await expect(page.locator('#edit-chat')).toBeVisible();
});
