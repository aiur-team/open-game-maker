import { expect, test, type Locator, type Page } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { artifactShot } from './support/artifact-shot';
import { buildId, installGameApi } from './support/mock-game-api';
import { bridgeState, setHidden } from './support/visibility';

test.use({ serviceWorkers: 'block' });
test.describe.configure({ timeout: 300_000 });

const at = '2026-12-24T00:00:00.000Z';
const job = {
  id: 'j_bug',
  gameId: 'game',
  branchId: 'main',
  creatorId: 'u1',
  kind: 'feature',
  complexity: 1,
  state: 'queued',
  pausedReason: null,
  start: 'now',
  startAt: null,
  slot: 'normal',
  plan: { title: 'The door never opens', tickets: [] },
  reservation: { nodes: [], total: 0 },
  reservationUnits: 0,
  usageUnits: 0,
  aiurRepo: null,
  aiurIssueNumber: null,
  idempotencyKey: 'edit:bug-1',
  createdAt: at,
  updatedAt: at,
  terminalAt: null,
};

/** Reports a bug from a running game and keeps talking to the agent; `rows` is what its chat then holds. */
async function reportBug(page: Page, rows = '', touch = true) {
  const press = (button: Locator) => (touch ? button.tap() : button.click());
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page);
  await page.route('**/api/v1/games', (route) =>
    route.fulfill({ json: { games: [{ id: 'game', ownerId: 'u1', title: 'Goblin Cellar', canEdit: true }] } }),
  );
  let filed = false;
  await page.route(/\/api\/v1\/jobs(\?.*)?$/, (route) => {
    if (route.request().method() === 'POST') {
      filed = true;
      return route.fulfill({ status: 202, json: { ...job, jobId: job.id } });
    }
    return route.fulfill({ json: { jobs: filed ? [job] : [] } });
  });
  await page.route('**/api/v1/reports', (route) =>
    route.fulfill({ status: 202, json: { reportId: 'r_1', route: 'stored' } }),
  );
  await page.route('**/api/v1/jobs/j_bug/chat*', (route) =>
    route.fulfill({ contentType: 'text/event-stream', body: `retry: 60000\n\n${rows}` }),
  );
  await page.goto(`/g/game?test&build=${buildId}`);
  await expect.poll(() => bridgeState(page), { timeout: 60_000 }).toBe('ready');
  await press(page.getByRole('button', { name: 'Menu', exact: true }));
  const paused = page.getByRole('dialog', { name: /^(Paused|Game menu)$/ });
  await press(paused.getByRole('button', { name: 'Report a bug' }));
  const report = page.getByRole('dialog', { name: 'Report a bug' });
  const text = report.getByRole('textbox', { name: 'Describe the issue' });
  const type = report.getByRole('button', { name: 'Type instead' });
  await expect(text.or(type)).toBeVisible();
  if (await type.isVisible()) await press(type);
  await text.fill('The door never opens');
  await press(report.getByRole('button', { name: 'Send' }));
  await press(report.getByRole('button', { name: 'Keep talking to the agent' }));
}

/* The chat of a report stands over the pause menu it was sent from. Its Menu makes the chat inert, so a menu that stays
   hidden leaves a screen that answers no tap at all. */
for (const [name, viewport] of [
  ['upright', { width: 390, height: 844 }],
  ['sideways', { width: 844, height: 390 }],
] as const) {
  test(`${name}: Menu and Back work in the chat of a bug report`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === 'desktop', 'touch only');
    await page.setViewportSize(viewport);
    await reportBug(page);
    const paused = page.getByRole('dialog', { name: /^(Paused|Game menu)$/ });
    const chat = page.getByRole('dialog', { name: job.plan.title });
    const chatMenu = chat.getByRole('link', { name: /Menu|request/i });
    const menu = page.locator('[data-menu="window"]').getByRole('dialog', { name: 'Menu' });
    await expect(chat).toBeVisible();
    for (const step of ['opened', 'after another app']) {
      if (step !== 'opened') {
        await setHidden(page, true);
        await setHidden(page, false);
      }
      await chatMenu.tap();
      await expect(menu, step).toBeVisible();
      await artifactShot(page, { path: testInfo.outputPath(`${name} menu ${step}.png`) });
      await menu.getByRole('button', { name: 'Close menu' }).tap();
      await expect(menu).toBeHidden();
    }

    await chat.getByRole('button', { name: 'Back' }).tap();
    await expect(chat).toBeHidden();
    await expect(paused.getByRole('button', { name: 'Resume' })).toBeVisible();
  });
}

test('the report shows its pictures and log, and the helper answers under it', async ({ page }, testInfo) => {
  const phone = testInfo.project.name !== 'desktop';
  await page.setViewportSize(phone ? { width: 390, height: 844 } : { width: 1280, height: 800 });
  const still = (index: number) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="hsl(${index * 70} 45% 40%)"/><circle cx="${index * 120}" cy="200" r="60" fill="#fff"/></svg>`;
  await page.route('**/blobs/sha256/*', (route) => {
    const index = Number(new URL(route.request().url()).pathname.at(-1));
    return route.fulfill({ contentType: 'image/svg+xml', body: still(index) });
  });
  const file = (index: number, kind: 'image' | 'text', name: string) => ({
    id: `a_${index}`,
    kind,
    name,
    mime: kind === 'image' ? 'image/webp' : 'text/plain',
    bytes: 900,
    blob_id: `sha256:${String(index).repeat(64)}`,
  });
  const reply = "The door stays shut although you have the key. I'll check what the key does to the door first.";
  const rows = [
    {
      id: 'm_report',
      actor: 'creator',
      text: 'The door never opens',
      attachments: [
        ...['15s-ago', '10s-ago', '5s-ago', 'now'].map((when, index) =>
          file(index + 1, 'image', `report-${index + 1}-${when}.webp`),
        ),
        file(5, 'text', 'bug-report-log.txt'),
      ],
    },
    { id: 'm_reply', actor: 'agent', text: reply },
  ].map((row, index) => {
    const data = JSON.stringify({ ...row, job_id: job.id, at, kind: 'text' });
    return `id: ${index + 1}\nevent: message\ndata: ${data}\n\n`;
  });
  const admitted = page.waitForRequest((request) => request.method() === 'POST' && /\/jobs$/.test(request.url()));
  await reportBug(page, rows.join(''), phone);
  expect((await admitted).postDataJSON()).toMatchObject({ plan: { title: 'The door never opens' } });

  const chat = page.getByRole('dialog', { name: job.plan.title });
  await expect(chat.getByText(reply)).toHaveCount(1);
  await expect(chat.getByText(reply)).toBeVisible();
  const pictures = chat.getByRole('img', { name: /^report-\d/ });
  await expect(pictures).toHaveCount(4);
  for (const picture of await pictures.all()) {
    await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    const box = (await picture.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  }
  await expect(chat.getByRole('link', { name: 'bug-report-log.txt' })).toHaveAttribute(
    'href',
    /\/blobs\/sha256\/5{64}/,
  );
  await artifactShot(page, { path: testInfo.outputPath('report chat.png') });
});
