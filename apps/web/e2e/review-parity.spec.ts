import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { openReviewDeck, openReviewItem } from '../../../packages/gm-cli/src/qa-review-checks';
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
  const dialog = await openReviewDeck(page, 20_000, 'Which HUD font reads best on a phone?', [
    'Moon gate prototype',
    'Which HUD font reads best on a phone?',
    'Which torch fits the vault?',
    'Which clone variants keep the pack look?',
    'Which walk loop and footstep?',
  ]);
  expect(page.viewportSize()).toEqual({ width: 390, height: 844 });

  // Item 8: the Recommended line sits above the options, and nothing runs off the side of the phone.
  const card = dialog.getByRole('region', { name: 'HUD font' });
  const recommended = card.getByText('Recommended: B: Mono');
  await expect(recommended).toBeVisible();
  expect((await recommended.boundingBox())!.y).toBeLessThan(
    (await card.locator('.worker-review-options').boundingBox())!.y,
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await capture(page, testInfo, 'parity-command-card');

  // Item 1: like one, dislike another with a reason, note the liked one and the whole card.
  await card.getByRole('button', { name: 'View option B' }).click();
  await rate(card, 'B: Mono', 'Like');
  await card.getByLabel('Note for B (optional)').fill('Mono, one size bigger');
  await card.getByRole('button', { name: 'View option A' }).click();
  await rate(card, 'A: Serif', 'Dislike');
  await card.getByLabel('Note for A (optional)').fill('Serif blurs at 12 px');
  await card.getByLabel('Note (optional)').first().fill('Keep the HUD quiet');
  // Every tappable control on the card is big enough for a thumb.
  for (const button of await card.getByRole('button').all()) {
    if (await button.isVisible()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(32);
  }
  const sent = Date.now();
  await card.getByRole('button', { name: 'Send' }).click();
  await returnToReview(page, 'HUD font');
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
  await reopen(page, 'Which torch fits the vault?');
  const torch = dialog.getByRole('region', { name: 'Torch style' });
  await torch.getByLabel('Note (optional)').first().fill('Neither; try a lantern');
  await torch.getByRole('button', { name: 'Send' }).click();
  await returnToReview(page, 'Torch style');
  expect(api.answers.find(({ path }) => path.endsWith('/commands/dec_0000000000000002/answer'))!.body).toEqual({
    option_id: 'iron',
    version: 1,
    review: { likes: [], dislikes: [], notes: 'Neither; try a lantern', reReview: false },
  });

  // Item 9: the PC core daemon's Command answers through the PC daemon, None of these.
  await reopen(page, 'Which walk loop and footstep?');
  const walk = dialog.getByRole('region', { name: 'Walk cycle' });
  await walk.getByRole('button', { name: 'None of these' }).click();
  await returnToReview(page, 'Walk cycle');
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
  const dialog = await openReviewDeck(page, 20_000, 'Which clone variants keep the pack look?');
  const card = dialog.getByRole('region', { name: 'Clone variants' });

  // Item 6: the original leads every row; the pipeline row reads Original | 3D | 2D pixel whatever order it arrived in.
  const tower = card.getByRole('region', { name: 'Tower' });
  const knight = card.getByRole('region', { name: 'Knight' });
  await expect(tower.locator('.review-matrix-cell > p')).toHaveText(['Original', 'Tall tower', 'Short tower']);
  await expect(knight.locator('.review-matrix-cell > p')).toHaveText(['Original', 'Knight 3D', 'Knight pixel']);
  // The original is for comparison: it carries no vote.
  await expect(tower.getByRole('button', { name: 'Like Tower', exact: true })).toHaveCount(0);

  // Item 2: cells are at least 96 px and the row scrolls sideways rather than squeezing them.
  for (const cell of await card.locator('.review-matrix-cell').all()) {
    expect((await cell.boundingBox())!.width).toBeGreaterThanOrEqual(96);
  }
  const cells = tower.locator('.review-matrix-cells');
  expect(await cells.evaluate((row) => getComputedStyle(row).overflowX)).toBe('auto');

  // Item 5: metadata under every image, originals included.
  await expect(card.locator('.review-matrix-cell .media-meta')).toHaveCount(6);
  await expect(tower.locator('.media-meta').first()).toHaveText(
    'pack original · free · gm-image-mock · route_media · 09:15',
  );
  await expect(knight.locator('.media-meta').nth(1)).toHaveText(
    '3D model render · trellis · $0.04 · gm-image-mock · route_media · 09:15',
  );
  await capture(page, testInfo, 'parity-matrix');

  // Item 2: inline thumbs under a cell, then the enlarged view with the original beside it, the same buttons and a note.
  await card.getByRole('button', { name: 'Like Tall tower', exact: true }).click();
  await card.getByRole('button', { name: 'Enlarge Short tower' }).click();
  const zoom = page.getByRole('dialog', { name: 'Short tower' });
  await expect(zoom.locator('.review-matrix-compare img')).toHaveCount(2);
  await zoom.getByRole('button', { name: 'Dislike Short tower' }).click();
  await zoom.getByRole('textbox', { name: 'Note for Short tower' }).fill('Too squat for the skyline');
  await capture(page, testInfo, 'parity-matrix-enlarged');
  await zoom.getByRole('button', { name: 'Close' }).click();
  await card.getByRole('button', { name: 'Send' }).click();
  await returnToReview(page, 'Clone variants');
  const answer = api.answers.find(({ path }) => path.startsWith('/api/v1/core/commands/dec_0000000000000003/answer'))!;
  expect(answer.path).toBe('/api/v1/core/commands/dec_0000000000000003/answer');
  expect(answer.body.review).toEqual({
    likes: ['tower-tall'],
    dislikes: [{ option_id: 'tower-short', reason: 'Too squat for the skyline' }],
    reReview: false,
  });
});

test('clips loop muted inline and sound waits for a tap (item 3)', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await install(page);
  const dialog = await openReviewDeck(page, 20_000, 'Which walk loop and footstep?');
  const card = dialog.getByRole('region', { name: 'Walk cycle' });
  const video = card.locator('video');
  await expect(video).toHaveJSProperty('muted', true);
  await expect(video).toHaveJSProperty('loop', true);
  await expect(video).toHaveAttribute('playsinline', '');
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeGreaterThan(0);
  await expect(card.locator('.media-meta')).toHaveText('in-game capture · free · gm-image-mock · route_media · 09:15');
  await capture(page, testInfo, 'parity-clip');

  await card.getByRole('button', { name: 'View option B' }).click();
  const audio = card.getByLabel('Footstep', { exact: true });
  await expect(audio).toHaveAttribute('controls', '');
  await page.waitForTimeout(1_000);
  await expect(audio).toHaveJSProperty('paused', true);
});

test('answered cards collapse to the title and the saved answer, and reopen to change (item 4)', async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  const api = await install(page);
  const dialog = await openReviewDeck(page, 20_000, 'Which HUD font reads best on a phone?');
  const card = dialog.getByRole('region', { name: 'HUD font' });
  await rate(card, 'A: Serif', 'Like');
  await card.getByLabel('Note (optional)').first().fill('Serif after all');
  await card.getByRole('button', { name: 'Send' }).click();
  await returnToReview(page, 'HUD font');

  await dialog.getByRole('button', { name: 'Next' }).click();
  const answered = dialog.getByRole('region', { name: 'Answered reviews' }).getByRole('button', { name: /^HUD font/ });
  await expect(answered).toContainText('Liked Serif · Serif after all');
  await capture(page, testInfo, 'parity-collapsed');

  // A closed Command reopens read-only: the saved answer, and the worker already has it.
  // The row is the session's copy until the ledger poll lands; either one reopens to the same answer.
  await answered.click();
  await expect(dialog.locator('.worker-review-saved')).toContainText('Liked Serif');
  await expect(dialog.locator('.worker-review-saved')).toContainText('Serif after all');
  await expect(dialog.getByRole('status')).toHaveText('The worker already has this answer.');

  // A core Command has no ledger: its row keeps the answer the deck sent, in Kevin's words.
  await reopen(page, 'Which clone variants keep the pack look?');
  const matrix = dialog.getByRole('region', { name: 'Clone variants' });
  await matrix.getByRole('button', { name: 'Dislike Short tower', exact: true }).click();
  await matrix.getByLabel('Note (optional)').fill('Keep the tall one only');
  await matrix.getByRole('button', { name: 'Send' }).click();
  await returnToReview(page, 'Clone variants');
  await dialog.getByRole('button', { name: 'Next' }).click();
  await expect(
    dialog.getByRole('region', { name: 'Answered reviews' }).getByRole('button', { name: /^Clone variants/ }),
  ).toContainText('disliked Short tower · Keep the tall one only');
  expect(api.answers).toHaveLength(2);
});

// #1124: Kevin no longer types "move on to prototyping"; the card names the rung and approves it in one tap.
test('a phase ticket card shows its rung and approves it in one tap', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const api = await install(page);
  const dialog = await openReviewDeck(page, 20_000, 'Which HUD font reads best on a phone?');
  await reopen(page, 'Which torch fits the vault?');
  const card = dialog.getByRole('region', { name: 'Torch style' });
  const strip = card.getByRole('list', { name: 'Phase' });
  await expect(strip.getByRole('listitem')).toHaveText(['Mock', 'Prototype', 'Build']);
  await expect(strip.locator('[aria-current="step"]')).toHaveText('Mock');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await capture(page, testInfo, 'phase-strip');
  await card.getByRole('button', { name: 'Approve → Prototype' }).click();
  await returnToReview(page, 'Torch style');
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
  const dialog = await openReviewDeck(page, 20_000, 'Moon gate prototype');
  const card = dialog.getByRole('region', { name: 'Review for ticket 215' });
  await expect(card.getByRole('link', { name: 'Play', exact: true })).toHaveAttribute(
    'href',
    `/g/${gameId}?mode=edit&build=b_proto`,
  );
  await expect
    .poll(() => card.locator('video').evaluate((element: HTMLVideoElement) => element.currentTime))
    .toBeGreaterThan(0);
  await expect(card.locator('.media-meta')).toBeVisible();
  await expect(card.getByText('Works now:')).toBeVisible();
  await expect(card.getByText('The gate opens at full moon; Phone controls')).toBeVisible();
  await expect(card.getByText('Known limitations:')).toBeVisible();
  await expect(card.getByText('Weigh in on:')).toBeVisible();
  // A prototype round carries its build; nothing claims its media is missing.
  await expect(dialog.getByText('No media; asking the agent…')).toHaveCount(0);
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
  const dialog = await openReviewDeck(page, 20_000, 'Moon gate prototype');
  const card = dialog.getByRole('region', { name: 'Review for ticket 215' });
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

// Back to the Builds rows and into another card, the way Kevin moves between sources.
async function returnToReview(page: Page, title: string) {
  const conversation = page.getByRole('dialog', { name: title });
  await expect(conversation).toBeVisible();
  await conversation.getByRole('button', { name: 'Back', exact: true }).click();
}

async function reopen(page: Page, title: string) {
  await page.getByRole('dialog', { name: 'Needs Review' }).getByRole('button', { name: 'Close' }).first().click();
  await openReviewItem(page, title);
}

async function rate(card: Locator, option: string, vote: 'Like' | 'Dislike') {
  await card.getByLabel(`Rate ${option}`).getByRole('button', { name: vote, exact: true }).click();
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
  await expect(list.getByRole('region', { name: 'Moon Vault' })).toContainText('Which HUD font');
  await list.getByRole('button', { name: /^Which HUD font/ }).click();
  const card = list.locator('[data-review-card]');
  await expect(card).toHaveCount(1);
  await expect(card.getByRole('button', { name: 'Open A: Serif' })).toBeVisible();
  const footprint = await card.locator('.rv-ab .cell').count();
  expect(footprint).toBe(3);
  await expect(card.getByRole('button', { name: 'A, thumbs up' })).toBeVisible();
  await card.getByRole('button', { name: 'A, thumbs up' }).click();
  await expect(card.getByRole('button', { name: 'Send review' })).toBeVisible();
  expect((await card.getByRole('button', { name: 'A, thumbs up' }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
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
