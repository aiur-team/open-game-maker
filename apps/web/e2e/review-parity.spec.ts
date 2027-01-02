import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { gameId } from './support/review-parity-fixtures';
import { install } from './support/install-review-parity';

// #1133: the in-app Needs Review deck against the review page Kevin used until now (#1124 items 1-9). One fixture per
// kind of card the page shows: a game's like/dislike Command, an inventory decision, a NUC core matrix with an
// original and a pipeline row, a PC core clip deck, and a prototype round. Each test walks one item on a 390x844
// phone and leaves a still in the run for docs/review-parity.md.
// eslint-disable-next-line no-restricted-properties
const gamesOrigin = `http://127.0.0.1:${process.env.OGM_WEB_BRIDGE_PORT ?? '10001'}`;

// The iPhone 13 project brings touch and a phone user agent; the viewport is the full 390x844 screen the page was judged on.
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 390, height: 844 } });

test.skip(({ isMobile }) => !isMobile, 'phone parity only');

test("every source reaches one deck and each answer reaches its worker in Kevin's words (items 1, 8, 9)", async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  const api = await install(page);
  const card = await openRequest(page, 'Which HUD font reads best on a phone?');
  expect(page.viewportSize()).toEqual({ width: 390, height: 844 });
  await expect(card.getByText('Recommended: B: Mono')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await capture(page, testInfo, 'parity-command-card');

  await rate(page, card, 'B', 'Mono', 'thumbs up', 'Mono, one size bigger');
  await rate(page, card, 'A', 'Serif', 'thumbs down', 'Serif blurs at 12 px');
  await card.getByLabel('Review note').fill('Keep the HUD quiet');
  const sent = Date.now();
  await card.getByRole('button', { name: 'Send review' }).click();
  await expect.poll(() => api.answers.length).toBe(1);

  // Item 9: the answer leaves the phone in Kevin's exact words (the worker-side minute is timed live in the doc).
  const font = api.answers.find(({ path }) => path === `/api/v1/games/${gameId}/commands/dec_0000000000000001/answer`)!;
  expect(font.at - sent).toBeLessThan(5_000);
  expect(font.body).toEqual({
    option_id: 'mono',
    version: 1,
    review: {
      likes: ['mono'],
      dislikes: [{ option_id: 'serif', reason: 'Serif blurs at 12 px' }],
      liked_notes: [{ option_id: 'mono', reason: 'Mono, one size bigger' }],
      notes: 'Keep the HUD quiet',
      reReview: false,
    },
  });

  // Item 1: an inventory decision answered with a note alone.
  const torch = await openRequest(page, 'Which torch fits the vault?');
  await torch.getByLabel('Review note').fill('Neither; try a lantern');
  await torch.getByRole('button', { name: 'Send review' }).click();
  await expect.poll(() => api.answers.length).toBe(2);
  expect(api.answers.find(({ path }) => path.endsWith('/commands/dec_0000000000000002/answer'))!.body).toEqual({
    option_id: 'iron',
    version: 1,
    review: { likes: [], dislikes: [], notes: 'Neither; try a lantern', reReview: false },
  });

  // Item 9: the PC core daemon's Command answers through the PC daemon, None of these.
  const walk = await openRequest(page, 'Which walk loop and footstep?');
  await rate(page, walk, 'A', 'Walk A', 'thumbs down');
  await rate(page, walk, 'B', 'Footstep', 'thumbs down');
  await walk.getByRole('button', { name: 'Send review' }).click();
  await expect.poll(() => api.answers.length).toBe(3);
  const pc = api.answers.find(({ path }) => path.includes('/core/commands/dec_0000000000000004/answer'))!;
  expect(pc.path).toBe('/api/v1/core/commands/dec_0000000000000004/answer?daemon=pc');
  expect(pc.body.review).toEqual({
    likes: [],
    dislikes: [{ option_id: 'walk-a' }, { option_id: 'step' }],
    reReview: false,
  });
  await capture(page, testInfo, 'parity-sources-answered');
});

test('matrix cards: original first, pipeline in order, vote and note in place or enlarged (items 2, 5, 6)', async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  const api = await install(page);
  const card = await openRequest(page, 'Which clone variants keep the pack look?');

  // Item 6: the original leads every row; the pipeline row reads Original | 3D | 2D pixel whatever order it arrived in.
  const tower = card.getByRole('region', { name: 'Tower' });
  const knight = card.getByRole('region', { name: 'Knight' });
  expect(
    await tower.locator('.choice img').evaluateAll((items) => items.map((item) => item.getAttribute('alt'))),
  ).toEqual(['Tower', 'Tall tower', 'Short tower']);
  expect(
    await knight.locator('.choice img').evaluateAll((items) => items.map((item) => item.getAttribute('alt'))),
  ).toEqual(['Knight', 'Knight 3D', 'Knight pixel']);
  await expect(tower.getByRole('button', { name: 'A, thumbs up' })).toHaveCount(0);
  await expect(card.locator('.media-meta')).toHaveCount(6);
  await expect(tower.locator('.media-meta').first()).toContainText('pack original');
  await expect(knight.locator('.media-meta').nth(1)).toContainText('3D model render');
  await capture(page, testInfo, 'parity-matrix');

  // Item 2: inline thumbs under a cell, then the enlarged view with the original beside it, the same buttons and a note.
  await card.getByRole('button', { name: 'B, thumbs up' }).click();
  await card.getByRole('button', { name: 'Open C: Short tower' }).click();
  const zoom = page.getByRole('dialog', { name: 'Short tower' });
  await expect(zoom.locator('.rv-compare img')).toHaveCount(2);
  await zoom.getByRole('button', { name: 'C, thumbs down' }).click();
  await zoom.getByRole('textbox', { name: 'Note on C' }).fill('Too squat for the skyline');
  await capture(page, testInfo, 'parity-matrix-enlarged');
  await zoom.getByRole('button', { name: 'Close' }).click();
  await card.getByRole('button', { name: 'Send review' }).click();
  await expect.poll(() => api.answers.length).toBe(1);
  const answer = api.answers.find(({ path }) => path.startsWith('/api/v1/core/commands/dec_0000000000000003/answer'))!;
  expect(answer.path).toBe('/api/v1/core/commands/dec_0000000000000003/answer');
  expect(answer.body.review).toEqual({
    likes: ['tower-tall'],
    dislikes: [{ option_id: 'tower-short', reason: 'Too squat for the skyline' }],
    reReview: false,
  });
});

test('clips loop in the picture viewer and sound waits for a tap (item 3)', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await install(page);
  const card = await openRequest(page, 'Which walk loop and footstep?');
  await card.getByRole('button', { name: 'Open A: Walk A' }).click();
  const viewer = page.getByRole('dialog', { name: 'Walk A' });
  const video = viewer.locator('video');
  await expect(video).toHaveJSProperty('loop', true);
  await expect(video).toHaveAttribute('playsinline', '');
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeGreaterThan(0);
  await expect(viewer.locator('.media-meta')).toHaveText(
    'in-game capture · free · gm-image-mock · route_media · 09:15',
  );
  await capture(page, testInfo, 'parity-clip');

  await viewer.getByRole('button', { name: 'Next' }).click();
  const audio = page.getByRole('dialog', { name: 'Footstep' }).getByLabel('Footstep audio');
  await expect(audio).toHaveAttribute('controls', '');
  await page.waitForTimeout(1_000);
  await expect(audio).toHaveJSProperty('paused', true);
});

test('answered cards collapse to the title and the saved answer, and reopen to change (item 4)', async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  const api = await install(page);
  const card = await openRequest(page, 'Which HUD font reads best on a phone?');
  await card.getByRole('button', { name: 'A, thumbs up' }).click();
  await card.getByLabel('Review note').fill('Serif after all');
  await card.getByRole('button', { name: 'Send review' }).click();
  await expect.poll(() => api.answers.length).toBe(1);
  const list = page.getByRole('dialog', { name: 'Tasks' });
  // The answered card leaves the open ones for the past ones (Kevin 2026-12-22).
  await list.getByRole('button', { name: /^Past Requests \d+$/ }).click();
  const answered = list.getByRole('button', { name: /^Open past request: Which HUD font/ });
  await expect(answered).toBeVisible();
  await capture(page, testInfo, 'parity-collapsed');
  await answered.click();
  const past = list.getByRole('article', { name: 'Which HUD font reads best on a phone?' });
  await expect(past.getByText(/Serif after all/)).toBeVisible();
  await expect(past.getByRole('button', { name: 'Send review' })).toHaveCount(0);
  await past.getByRole('button', { name: 'Collapse' }).click();
  const matrix = await openRequest(page, 'Which clone variants keep the pack look?');
  await rate(page, matrix, 'C', 'Short tower', 'thumbs down');
  await matrix.getByLabel('Review note').fill('Keep the tall one only');
  await matrix.getByRole('button', { name: 'Send review' }).click();
  await expect.poll(() => api.answers.length).toBe(2);
  await expect(list.getByRole('button', { name: /^Open past request: Which clone variants/ })).toBeVisible();
});

// #1124: Kevin no longer types "move on to prototyping"; the card names the rung and approves it in one tap.
test('a phase ticket card shows its rung and approves it in one tap', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const api = await install(page);
  const card = await openRequest(page, 'Which torch fits the vault?');
  const strip = card.getByRole('list', { name: 'Phase' });
  await expect(strip.getByRole('listitem')).toHaveText(['Mock', 'Prototype', 'Build']);
  await expect(strip.locator('[aria-current="step"]')).toHaveText('Mock');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await capture(page, testInfo, 'phase-strip');
  await card.getByRole('button', { name: 'Approve → Prototype' }).click();
  await expect.poll(() => api.answers.length).toBe(1);
  expect(api.answers.find(({ path }) => path.endsWith('/commands/dec_0000000000000002/answer'))!.body).toEqual({
    option_id: 'iron',
    version: 1,
    review: { likes: [], dislikes: [] },
    advance: 'prototype',
  });
  await capture(page, testInfo, 'phase-approved');
});

test('a prototype card shows the play link, the clip, works now, limitations and what to weigh in on (item 7)', async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  const api = await install(page);
  const card = await openRequest(page, 'Moon gate prototype');
  await expect(card.getByRole('link', { name: 'Play', exact: true })).toHaveAttribute(
    'href',
    `/g/${gameId}?mode=edit&build=b_proto`,
  );
  await card.getByRole('button', { name: 'Open A: Option A' }).click();
  const viewer = page.getByRole('dialog', { name: 'Option A' });
  await expect
    .poll(() => viewer.locator('video').evaluate((element: HTMLVideoElement) => element.currentTime))
    .toBeGreaterThan(0);
  await viewer.getByRole('button', { name: 'Close' }).click();
  await expect(card.locator('.media-meta')).toBeVisible();
  await expect(card.getByText('Works now:')).toBeVisible();
  await expect(card.getByText('The gate opens at full moon; Phone controls')).toBeVisible();
  await expect(card.getByText('Known limitations:')).toBeVisible();
  await expect(card.getByText('Weigh in on: Which colour is the gate? Recommended: Silver')).toBeVisible();
  await expect(card.getByText('gate-colour')).toHaveCount(0);
  // A prototype round carries its build; nothing claims its media is missing.
  await expect(card.getByText('No media; asking the agent…')).toHaveCount(0);
  await capture(page, testInfo, 'parity-prototype');
  expect(api.roundAnswers).toEqual([]);
});

// #1278: from the home-screen app, a build link left for the browser on the games host. It opens the game's editor.
test("Play this build opens that build in the game's editor without leaving the home-screen app", async ({
  page,
  context,
}, testInfo) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'standalone', { value: true });
    const matchMedia = window.matchMedia.bind(window);
    window.matchMedia = (query: string) =>
      query.includes('display-mode: standalone')
        ? ({ ...matchMedia(query), matches: true, media: query } as MediaQueryList)
        : matchMedia(query);
  });
  await install(page);
  const frames: string[] = [];
  page.on('request', (request) => {
    if (request.url().startsWith(gamesOrigin)) frames.push(request.url());
  });
  const card = await openRequest(page, 'Moon gate prototype');
  const appOrigin = new URL(page.url()).origin;
  await card.getByRole('link', { name: 'Play', exact: true }).tap();
  await expect(page).toHaveURL(`${appOrigin}/g/${gameId}?mode=edit&build=b_proto`);
  await expect(page.getByRole('dialog', { name: 'Needs Review' })).toHaveCount(0);
  expect(context.pages()).toHaveLength(1);
  await expect(page.locator('.game-screen.is-editing')).toBeVisible();
  /* The reviewed build boots in the editor's preview, not the branch head. */
  await expect.poll(() => frames.find((url) => url.includes(`/frame-bootstrap/${gameId}/b_proto/`))).toBeTruthy();
  expect(frames.some((url) => url.includes('/b_head/'))).toBe(false);
  await expect(page.locator('.game-frame iframe')).not.toHaveAttribute('src');
  await capture(page, testInfo, 'build-link-editor');
  /* The bridge fixture never reports its load done, so its cover stays up; this still hides it to show the frame. */
  const path = testInfo.outputPath('build-link-editor-frame.png');
  await page.screenshot({ path, style: '.game-loading-layer { display: none !important; }' });
  await testInfo.attach('build-link-editor-frame', { path, contentType: 'image/png' });
});

async function openRequest(page: Page, question: string): Promise<Locator> {
  const list = page.getByRole('dialog', { name: 'Tasks' });
  if (!(await list.isVisible())) await page.goto('/all?menu=reviews');
  const row = list
    .getByRole('button')
    .filter({ has: page.getByText(question, { exact: true }) })
    .first();
  await row.click();
  const card = list.getByRole('article', { name: question });
  await expect(card).toBeVisible();
  return card;
}

async function rate(
  page: Page,
  card: Locator,
  letter: string,
  label: string,
  vote: 'thumbs up' | 'thumbs down',
  note?: string,
) {
  await card.getByRole('button', { name: `Open ${letter}: ${label}` }).click();
  const viewer = page.getByRole('dialog', { name: label });
  await viewer.getByRole('button', { name: `${letter}, ${vote}` }).click();
  if (note) await viewer.getByLabel(`Note on ${letter}`).fill(note);
  await viewer.getByRole('button', { name: 'Close' }).click();
}

async function capture(page: Page, testInfo: TestInfo, name: string) {
  await page.waitForTimeout(200);
  const path = testInfo.outputPath(`${name}.png`);
  await page.screenshot({ path });
  await testInfo.attach(name, { path, contentType: 'image/png' });
}

test('library and editor requests expand the same review card on a phone', async ({ page }) => {
  await install(page);
  const menu = page.getByRole('button', { name: 'Menu', exact: true }).first();
  await menu.click();
  await page.getByRole('button', { name: /Requests, \d+ open/ }).click();
  const list = page.getByRole('dialog', { name: 'Tasks' });
  const requests = list.getByRole('region', { name: 'Requests', exact: true });
  await expect(requests.getByRole('heading', { name: 'Moon Vault' })).toBeVisible();
  await expect(requests).toContainText('Which HUD font');
  await list.getByRole('button', { name: /^Which HUD font/ }).click();
  const card = list.locator('[data-review-card]');
  await expect(card).toHaveCount(1);
  await expect(card.getByRole('button', { name: 'Open A: Serif' })).toBeVisible();
  const footprint = await card.locator('.rv-ab .cell').count();
  expect(footprint).toBe(3);
  await expect(card.getByRole('button', { name: 'A, thumbs up' })).toBeVisible();
  await card.getByRole('button', { name: 'A, thumbs up' }).click();
  await expect(card.getByRole('button', { name: 'Send review' })).toBeVisible();
  // The approved 36px visible letter has a larger pseudo-element hit region.
  const hitSize = await card.getByRole('button', { name: 'A, thumbs up' }).evaluate((button) => {
    const inset = Number.parseFloat(getComputedStyle(button, '::after').top);
    return button.getBoundingClientRect().height - 2 * inset;
  });
  expect(hitSize).toBeGreaterThanOrEqual(44);
  await card.getByRole('button', { name: 'Collapse' }).click();
  await expect(card).toHaveCount(0);
  await page.goto(`/g/${gameId}?mode=edit`);
  await menu.click();
  await page.getByRole('button', { name: /Requests, \d+ open/ }).click();
  await expect(list.getByText('Which clone variants keep the pack look?')).toHaveCount(0);
  await list.getByRole('button', { name: /^Which HUD font/ }).click();
  await expect(card).toHaveCount(1);
  await expect(card.locator('.rv-ab .cell')).toHaveCount(footprint);
  await expect(card.getByRole('button', { name: 'A, thumbs up' })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Show in chat' })).toBeVisible();
});
