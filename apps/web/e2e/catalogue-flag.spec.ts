import { expect, test, type Route } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { artifactShot } from './support/artifact-shot';

// #1524: from an asset's detail, "Useful for a game" opens the CatFlag sheet (prototypes/ogm-glass/CatFlag.html):
// pick one of the creator's games, write a note, send. The note must reach that game's agent through its ticket
// conversation, carrying the asset id and a preview link, or the agent never learns which asset was meant.
const ASSET = {
  id: 'quaternius-ual:sword-attack',
  title: 'Sword attack',
  kind: 'texture',
  pack: { id: 'quaternius-ual', title: 'Quaternius UAL' },
  license: 'CC0',
  rights: { uses: ['game'], attribution: null },
  aiGenerated: false,
  usedIn: [],
  previews: { thumb: '/api/catalog/media/sword.svg' },
};
const GAMES = [
  { id: 'dusk', title: 'Dusk Helm', canEdit: true, coverUrl: '/api/catalog/media/cover-dusk.svg', hue: 28 },
  { id: 'blobs', title: 'Blobs VS Blocks', canEdit: true, coverUrl: '/api/catalog/media/cover-blobs.svg', hue: 300 },
  { id: 'goblin', title: 'Goblin Cellar', canEdit: true, coverUrl: '/api/catalog/media/cover-goblin.svg', hue: 120 },
  { id: 'theirs', title: 'Not mine', canEdit: false, coverUrl: '/api/catalog/media/cover-theirs.svg', hue: 200 },
];

function svg(hue: number) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><defs><linearGradient id="g" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue} 60% 55%)"/><stop offset="1" stop-color="hsl(${hue + 40} 50% 25%)"/></linearGradient></defs><rect width="400" height="300" fill="url(#g)"/></svg>`;
}

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

test('flagging an asset sends the note, asset id and preview link to the chosen game agent', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'The viewport is set here; one browser covers it');
  // Three screenshots can take almost a minute on the parallel CI software renderer.
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('https://fonts.googleapis.com/**', (route) =>
    route.fulfill({ contentType: 'text/css; charset=utf-8', body: '' }),
  );
  await page.route('https://fonts.gstatic.com/**', (route) => route.abort());
  await installAuthRoutes(page, { signedIn: true });
  const sent: { path: string; body: Record<string, unknown> }[] = [];
  await page.route('**/api/catalog/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/catalog/media/sword.svg') return route.fulfill({ contentType: 'image/svg+xml', body: svg(210) });
    const cover = GAMES.find((game) => game.coverUrl === path);
    if (cover) return route.fulfill({ contentType: 'image/svg+xml', body: svg(cover.hue) });
    if (path === `/api/catalog/assets/${encodeURIComponent(ASSET.id)}`) return json(route, ASSET);
    if (path === '/api/catalog/assets') return json(route, { assets: [ASSET], facets: {}, nextCursor: null });
    if (path === '/api/catalog/packs') return json(route, { packs: [] });
    return json(route, { error: 'not_found' }, 404);
  });
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace('/api/v1', '');
    if (path === '/me') return json(route, { user: { id: 'u1' }, platformRole: 'none', capability: 'creator' });
    if (path === '/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
    if (path === '/notifications') return json(route, []);
    if (path === '/games' && request.method() === 'GET') return json(route, { games: GAMES });
    if (path === '/games/blobs/workers') return json(route, { workers: [{ ticket: '1612', running: true }] });
    if (path === '/telemetry/client-events') return json(route, {});
    if (request.method() === 'POST') {
      sent.push({ path, body: request.postDataJSON() as Record<string, unknown> });
      return json(route, { status: 'sent' });
    }
    return json(route, {});
  });

  await page.goto(`/all/catalogue/asset/${encodeURIComponent(ASSET.id)}`);
  await page.getByRole('button', { name: 'Useful for a game' }).click();
  const sheet = page.getByRole('region', { name: 'Useful for a game' });
  await expect(sheet).toBeVisible();
  // CatFlag: the header's flag orb gives way to the open sheet.
  await expect(page.getByRole('button', { name: 'Useful for a game' })).toBeHidden();
  // Escape closes it like the Close orb, and the flag orb opens it again.
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await page.getByRole('button', { name: 'Useful for a game' }).click();
  await expect(sheet).toBeVisible();
  // Only games the creator can edit are offered.
  await expect(sheet.getByRole('button', { name: 'Not mine' })).toHaveCount(0);
  await sheet.getByRole('button', { name: 'Blobs VS Blocks' }).click();
  await sheet.getByRole('textbox').fill('Heavy swing for the second combo hit.');
  await page.waitForTimeout(500); /* the sheet's entrance */
  for (const [width, height] of [
    [390, 844],
    [844, 390],
    [1180, 820],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(300);
    await artifactShot(page, { path: testInfo.outputPath(`catalogue-flag-${width}x${height}.png`) });
  }
  await sheet.getByRole('button', { name: "Send to Blobs VS Blocks's agent" }).click();

  await expect(sheet).toHaveCount(0);
  expect(sent).toHaveLength(1);
  expect(sent[0]!.path).toBe('/games/blobs/tickets/1612/conversation');
  const text = String(sent[0]!.body.text);
  expect(text).toContain('Useful for Blobs VS Blocks: Sword attack (Quaternius UAL)');
  expect(text).toContain(`Asset id: ${ASSET.id}`);
  expect(text).toContain(`/all/catalogue/asset/${encodeURIComponent(ASSET.id)}`);
  expect(text).toContain('Heavy swing for the second combo hit.');
});
