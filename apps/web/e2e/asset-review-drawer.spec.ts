import { expect, test, type Page, type Route } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
// Five stills on software GL take most of this budget.
test.setTimeout(300_000);

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

// Every licence the catalogue can show; none of them is labelled on a tile.
const tiles = [
  ['Globe example', ['style-reference']],
  ['City of Oldport', ['in-game']],
  ['Town of Elmire', []],
  ['CA Inn 01', ['in-game', 'style-reference'], 'Kenney'],
  ['CA Inn 02', ['in-game', 'style-reference']],
].map(([title, uses, attribution]) => ({
  id: String(title).toLowerCase().replaceAll(' ', '-'),
  title,
  kind: 'map',
  pack: { id: 'maps', title: 'Maps' },
  license: attribution ? 'CC-BY-4.0' : 'CC0-1.0',
  rights: { uses, attribution: attribution ?? null },
  previews: {},
  usedIn: [],
}));

async function installRoutes(page: Page) {
  await installAuthRoutes(page, { signedIn: true });
  await page.route('**/api/catalog/style-families', (route) => json(route, []));
  await page.route('**/api/catalog/browser', (route) =>
    json(route, { trail: [], categories: [], packs: {}, assets: tiles, nextCursor: null }),
  );
  const sent: Array<{ text?: string }> = [];
  await page.route('**/api/v1/**', async (route) => {
    const { pathname } = new URL(route.request().url());
    const method = route.request().method();
    if (pathname === '/api/v1/me')
      return json(route, { user: { id: 'u1' }, platformRole: 'admin', capability: 'creator' });
    if (pathname === '/api/v1/me/executor/thread') return json(route, { conversation_id: 'conv', can_send: true });
    if (pathname === '/api/v1/me/executor/thread/messages' && method === 'POST') {
      const body = route.request().postDataJSON() as { text?: string };
      sent.push(body);
      const message = { id: 'pos_1', pos: 1, role: 'operator', text: body.text, attachments: [] };
      return json(route, { message: { ...message, request_id: 1, delivery: 'delivered' } }, 202);
    }
    if (pathname === '/api/v1/me/executor/thread/messages')
      return json(route, { messages: [], next_after: 0, queued: [] });
    if (pathname === '/api/v1/notifications/stream')
      return route.fulfill({ contentType: 'text/event-stream', body: 'retry: 60000\n\n' });
    if (pathname === '/api/v1/telemetry/client-events') return route.fulfill({ status: 204 });
    if (pathname === '/api/v1/games') return json(route, { games: [] });
    if (pathname === '/api/v1/jobs') return json(route, { jobs: [] });
    if (pathname.endsWith('/workers'))
      return json(route, { workers: [], daemonUnavailable: false, trackerStale: false, cursor: 0, completed: [] });
    if (pathname.endsWith('/commands') || pathname.endsWith('/core-commands'))
      return json(route, { commands: [], sessions: [], targets: [] });
    return json(route, { error: 'not_mocked' }, 404);
  });
  return sent;
}

test('thumbs, a note and picks survive the drawer and reach the agent in one message', async ({
  page,
  hasTouch,
}, testInfo) => {
  await page.setViewportSize(hasTouch ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  const sent = await installRoutes(page);
  await page.goto('/all');
  await page.locator('.executor-chat-bar').getByRole('button', { name: 'Open the Executor chat' }).first().click();
  const chat = page.getByRole('dialog', { name: 'Executor' });
  const shot = async (name: string) =>
    testInfo.attach(name, {
      body: await page.screenshot({ path: testInfo.outputPath(`${name.replaceAll(' ', '-')}.png`) }),
      contentType: 'image/png',
    });
  const openDrawer = async () => {
    await chat.getByRole('button', { name: 'Add assets', exact: true }).click();
    const drawer = page.getByRole('dialog', { name: 'Add assets' });
    await expect(drawer.getByRole('button', { name: /^Review Globe example/ })).toBeVisible();
    return drawer;
  };
  const review = async (name: string, vote: string, note?: string) => {
    await drawer.getByRole('button', { name: `Review ${name}`, exact: true }).click();
    const dialog = page.getByRole('dialog', { name });
    await dialog.getByRole('button', { name: vote }).click();
    if (note) await dialog.getByRole('textbox').fill(note);
    await dialog.getByRole('button', { name: 'Done' }).click();
  };

  let drawer = await openDrawer();
  // Kevin (12-20): no licence labels on asset tiles; the licence stays in the asset's detail view.
  await expect(drawer.locator('.asset-browser-card-wrap')).toHaveCount(5);
  await expect(drawer.locator('.catalogue-licence')).toHaveCount(0);
  await shot('maps');

  // A reference-only map cannot be allowed in a game, so it gets the thumbs down.
  await review('City of Oldport', 'Thumbs up');
  await review('Globe example', 'Thumbs down', 'Too dark for a town');
  await shot('reviews queued');
  await drawer.getByRole('button', { name: 'Close asset browser' }).click();
  await expect(drawer).toBeHidden();

  drawer = await openDrawer();
  await expect(drawer.getByRole('button', { name: 'Review City of Oldport, thumbs up' })).toBeVisible();
  await expect(drawer.getByRole('button', { name: 'Review Globe example, thumbs down, has a note' })).toBeVisible();
  for (const name of ['Town of Elmire', 'CA Inn 01', 'CA Inn 02'])
    await drawer.getByRole('checkbox', { name: `Select ${name}`, exact: true }).click();
  await shot('picks selected');
  await drawer.getByRole('button', { name: 'Attach to chat' }).click();
  await expect(drawer).toBeHidden();

  const tags = chat.getByLabel('Tagged assets');
  await expect(tags.locator('.ogm-glass-asset-chip')).toHaveCount(5);
  await shot('message chips');
  // Five are one stack, which opens the list of all with what was said about each.
  await chat.getByRole('button', { name: 'Review City of Oldport + 4 more' }).click();
  const all = page.getByRole('dialog', { name: 'Ratings' });
  await expect(all.getByRole('button', { name: /^Thumbs up/u, pressed: true })).toHaveCount(1);
  await expect(all.getByRole('button', { name: /^Thumbs down/u, pressed: true })).toHaveCount(1);
  await expect(all.getByRole('textbox', { name: 'Note on Globe example' })).toHaveValue('Too dark for a town');
  await all.getByRole('button', { name: 'Close ratings' }).click();

  await chat.getByRole('button', { name: 'Send tagged assets' }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.text).toContain(
    'Asset IDs: ["city-of-oldport","globe-example","town-of-elmire","ca-inn-01","ca-inn-02"]',
  );
  expect(sent[0]!.text).toContain('Asset notes: [{"id":"globe-example","note":"Too dark for a town"}]');
  expect(sent[0]!.text).toContain(
    'Asset reviews: [{"id":"city-of-oldport","review":"want"},{"id":"globe-example","review":"avoid"}]',
  );
});
