import { expect, test, type Page, type Route, type TestInfo } from '@playwright/test';
import { Buffer } from 'node:buffer';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import {
  openReviewDeck,
  openReviewItem,
  optionFailures,
  swipeDeckFailures,
} from '../../../packages/gm-cli/src/qa-review-checks';
import { swipeReviewMedia } from '../../../packages/gm-cli/src/qa-review-touch';
import { installAuthRoutes } from './fixtures/auth-routes';
import { installNewRoutes } from './fixtures/new-routes';
import { installGameApi } from './support/mock-game-api';

const gameId = 'g_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e6f';
const runningJob = {
  id: 'j_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e6f',
  gameId,
  branchId: 'main',
  creatorId: 'u1',
  kind: 'feature',
  complexity: 2,
  state: 'running',
  pausedReason: null,
  start: 'now',
  startAt: null,
  slot: 'edit',
  plan: {
    title: 'Add the moon gate',
    summary: 'Add a moon gate.',
    scope: { included: ['gate'], excluded: [] },
    tickets: [],
  },
  reservation: { sizeClass: 'small', confidence: 'high' },
  reservationUnits: 1,
  usageUnits: 0.42,
  aiurRepo: 'its-everdred/open-games',
  aiurIssueNumber: 211,
  idempotencyKey: null,
  createdAt: '2026-11-03T18:00:00.000Z',
  updatedAt: new Date().toISOString(),
  terminalAt: null,
  stage: 'building',
  stageText: 'Building the moon gate',
  progressPercent: 42,
  openRequestCount: 2,
};

// Blobs is a registered game: its decisions come from its own aiur instance and no build job owns them (#596).
const blobsId = 'g_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e70';
const decision = (n: number, topic: string, question: string, labels: [string, string], blocking = false) => ({
  game_id: blobsId,
  game_title: 'Blobs',
  job_id: null,
  ticket: '570',
  title: topic,
  summary: topic,
  command_id: `d_blobs_${n}`,
  decision_id: `d_blobs_${n}`,
  version: 1,
  question,
  options: labels.map((label, index) => ({ id: `o${index + 1}`, label })),
  blocking,
  opened_at: `2026-11-08T0${n}:00:00.000Z`,
  review_number: n,
});
const blobsDecisions = () => [
  decision(1, 'Blob colours', 'Which colours should the blobs be?', ['Bright', 'Pastel'], true),
  decision(2, 'Jump feel', 'How should a jump feel?', ['Floaty', 'Snappy']),
  decision(3, 'Level length', 'How long should a level be?', ['One minute', 'Three minutes']),
];
const energyView = {
  level: 'limited',
  preference: 'balanced',
  windows: [
    { window: 'day', usedPercent: 40, resetsAt: '2026-11-09T08:00:00.000Z' },
    { window: 'week', usedPercent: 80, resetsAt: '2026-11-09T08:00:00.000Z' },
    { window: 'month', usedPercent: null, resetsAt: '2026-12-01T08:00:00.000Z' },
  ],
  services: [
    { service: 'voice', usedPercent: null },
    { service: 'images', usedPercent: null },
  ],
};

test.use({ serviceWorkers: 'block' });

test('shows review ages and restores a dismissed card', async ({ page }, testInfo) => {
  test.setTimeout(600_000);
  await page.clock.install();
  await installAuthRoutes(page, { signedIn: true });
  await stubBrandArt(page);
  await installGamesMenuApi(page);
  const still = resolve(import.meta.dirname, '../../../packages/gm-cli/qa/review-e2e/still.png');
  await page.route('**/qa-media/still.png', (route) => route.fulfill({ path: still, contentType: 'image/png' }));
  await page.route(/\/api\/v1\/games$/, (route) =>
    json(route, {
      games: [
        {
          id: gameId,
          ownerId: 'u1',
          title: 'Moon Vault',
          coverUrl: '/qa-media/still.png',
          createdAt: '2026-11-03T17:00:00.000Z',
        },
      ],
    }),
  );
  let dismissed = false;
  const question =
    'Where should the character stand beside the board, and does the stump placement look right next to it?';
  const rounds = [
    {
      id: 'r1',
      ticket: '41',
      round: 2,
      question,
      postedAt: new Date(Date.now() - 3 * 3600_000).toISOString(),
      media: [{ kind: 'still', url: '/qa-media/still.png' }],
    },
    {
      id: 'r2',
      ticket: '41',
      round: 1,
      question: 'Does the gate look right?',
      postedAt: new Date(Date.now() - 48 * 3600_000).toISOString(),
      media: [],
    },
  ];
  await page.route(/\/api\/v1\/games\/[^/]+\/review-rounds\?/, (route) =>
    json(route, { rounds: dismissed ? rounds.slice(1) : rounds }),
  );
  await page.route(/\/api\/v1\/games\/[^/]+\/previews$/, (route) => json(route, { previews: [] }));
  await page.route(/\/review-rounds\/r1\/dismiss$/, (route) => {
    dismissed = route.request().method() === 'POST';
    return json(route, dismissed ? { status: 'dismissed', remainingMs: 5000 } : { status: 'restored' });
  });
  await page.goto('/all');
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('button', { name: 'Tasks, 2 open' }).click();
  const list = page.getByRole('dialog', { name: 'Tasks' });
  await expect(list).toContainText('3h');
  await expect(list).toContainText('2d');
  await expect(list).not.toContainText('#41');
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 844, height: 390 },
    { width: 820, height: 1180 },
    { width: 1180, height: 820 },
    { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize(viewport);
    if (viewport.width === 1440) await list.getByRole('button', { name: /^Where should/ }).click();
    await capturePhone(page, testInfo, `reviews-${viewport.width}x${viewport.height}`);
    if (viewport.width === 1440)
      await page
        .getByRole('dialog', { name: 'Needs Review' })
        .getByRole('button', { name: 'Close', exact: true })
        .click();
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  await list.getByRole('button', { name: `Dismiss: ${question}` }).click();
  await expect(list.getByText('Dismissed', { exact: true })).toBeVisible();
  await capturePhone(page, testInfo, 'reviews-undo');
  await list.getByRole('button', { name: 'Undo' }).click();
  await expect(list.getByText(question, { exact: true })).toBeVisible();
});

test('reviews a queue with swipe, undo, notes and an option pick', async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  await installAuthRoutes(page, { signedIn: true });
  await stubBrandArt(page);
  await installGamesMenuApi(page);
  let roundAnswer: unknown;
  let choiceAnswer: unknown;
  let asked = 0;
  const fixtures = resolve(import.meta.dirname, '../../../packages/gm-cli/qa/review-e2e');
  const mediaFiles = [
    { file: 'still.png', mime: 'image/png', kind: 'image' },
    { file: 'clip.mp4', mime: 'video/mp4', kind: 'video' },
    { file: 'sound.mp3', mime: 'audio/mpeg', kind: 'audio' },
  ];
  for (const { file, mime } of mediaFiles) {
    await page.route(`**/qa-media/${file}`, (route) =>
      route.fulfill({ path: resolve(fixtures, file), contentType: mime }),
    );
  }
  const options = ['A', 'B', 'C'].map((label, index) => ({
    id: label.toLowerCase(),
    label,
    media: { url: `/qa-media/${mediaFiles[index]!.file}`, kind: mediaFiles[index]!.kind, width: 100, height: 100 },
  }));
  await page.route(/\/api\/v1\/me\/commands(?:\?.*)?$/, (route) =>
    json(route, {
      commands: [
        {
          game_id: gameId,
          game_title: 'Moon Vault',
          job_id: null,
          ticket: '43',
          title: 'Choose',
          command_id: 'c',
          decision_id: 'd',
          version: 1,
          question: 'Which?',
          options,
          blocking: true,
          opened_at: '2026-11-13T00:00:00Z',
        },
      ],
      sessions: [],
    }),
  );
  await page.route(/\/api\/v1\/games\/[^/]+\/review-rounds\?/, (route) =>
    json(route, {
      rounds: [
        {
          id: 'r1',
          ticket: '41',
          question: 'Review?',
          media: [
            { kind: 'still', url: '/qa-media/still.png', role: 'target' },
            { kind: 'still', url: '/qa-media/still.png' },
            { kind: 'clip', url: '/qa-media/clip.mp4' },
            { kind: 'audio', url: '/qa-media/sound.mp3' },
          ],
        },
        { id: 'r2', ticket: '42', question: 'Missing?', media: [] },
      ],
    }),
  );
  await page.route(/\/api\/v1\/games\/[^/]+\/previews$/, (route) => json(route, { previews: [] }));
  await page.route(/\/review-rounds\/r2\/missing-media$/, (route) => {
    asked++;
    return json(route, { status: 'asked' });
  });
  await page.route(/\/review-rounds\/r1\/answer$/, (route) => {
    roundAnswer = route.request().postDataJSON();
    return json(route, { status: 'answered' });
  });
  await page.route(/\/review-rounds\/r1\/status$/, (route) =>
    json(route, { status: roundAnswer ? 'sent' : 'pending' }),
  );
  await page.route(/\/commands\/d\/answer$/, (route) => {
    choiceAnswer = route.request().postDataJSON();
    return json(route, { status: 'answered' });
  });
  await page.goto('/all');
  // The prod review E2E's own step (#891): if this path changes, the prod run would break, so CI fails here first.
  const dialog = await openReviewDeck(page, 20_000, 'Review?', ['Review?', 'Missing?', 'Which?']);
  await expect(dialog.getByText('3 left')).toBeVisible();
  await expect(dialog.getByLabel('Concept target and review')).toBeVisible();
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 844, height: 390 },
    { width: 820, height: 1180 },
    { width: 1180, height: 820 },
  ]) {
    await page.setViewportSize(viewport);
    await expect(dialog.getByRole('button', { name: 'Looks good' })).toBeInViewport();
    await expect(dialog.getByRole('button', { name: 'Needs changes' })).toBeInViewport();
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(dialog.locator('video')).toHaveAttribute('loop');
  await expect(dialog.locator('audio')).toHaveCount(1);
  await expect
    .poll(() => dialog.locator('img[alt="Review"]').evaluate((image) => (image as HTMLImageElement).naturalWidth))
    .toBeGreaterThan(0);
  await expect.poll(() => dialog.locator('video').evaluate((video) => video.readyState)).toBeGreaterThanOrEqual(2);
  await expect.poll(() => dialog.locator('audio').evaluate((audio) => audio.duration)).toBeGreaterThan(1);
  expect(await swipeDeckFailures(page, dialog)).toEqual([]);
  const roundStill = testInfo.outputPath('review-round.png');
  await page.screenshot({ path: roundStill });
  await testInfo.attach('review-round', { path: roundStill, contentType: 'image/png' });
  await expect.poll(() => asked).toBe(1);
  const media = dialog.locator('.review-deck-playable').first();
  const touch = await page.context().newCDPSession(page);
  const scroller = dialog.locator('.worker-review-swipe');
  const startBox = (await media.boundingBox())!;
  const startX = startBox.x + startBox.width / 2;
  const startY = startBox.y + startBox.height * 0.8;
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: startX, y: startY }] });
  for (let step = 1; step <= 5; step++) {
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: startX, y: startY - 25 * step }],
    });
    await page.waitForTimeout(20);
  }
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await touch.detach();
  await expect.poll(() => scroller.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  await scroller.evaluate((element) => {
    element.scrollTop = 0;
  });
  await swipeReviewMedia(page, true, '.worker-review-swipe video');
  await expect(page.getByRole('button', { name: 'Undo' })).toBeEnabled();
  await page.getByRole('button', { name: 'Undo' }).click();
  await scroller.evaluate((element) => {
    element.scrollTop = 0;
  });
  await swipeReviewMedia(page, true);
  await page.getByRole('button', { name: 'Undo' }).click();
  expect(roundAnswer).toBeUndefined();
  await swipeReviewMedia(page, false);
  await page.getByLabel('Note (optional)').fill('More contrast');
  await page.getByRole('button', { name: 'Send changes' }).click();
  await expect
    .poll(() => roundAnswer, { timeout: 10_000 })
    .toEqual({ verdict: 'needs_work', note: 'More contrast', reReview: false });
  const conversation = page.getByRole('dialog', { name: 'Ticket 41' });
  await expect(conversation).toBeVisible();
  await conversation.getByRole('button', { name: 'Close' }).click();
  await dialog.getByRole('button', { name: 'Next' }).click();
  await expect(dialog.getByText('Asked the agent for media in the next round.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Close' }).click();
  await openReviewItem(page, 'Which?');
  expect(await optionFailures(dialog, 3)).toEqual([]);
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 844, height: 390 },
    { width: 820, height: 1180 },
    { width: 1180, height: 820 },
  ]) {
    await page.setViewportSize(viewport);
    await swipeReviewMedia(page, false, '.worker-review-option img');
    await expect(dialog.getByRole('button', { name: 'View option B' })).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => dialog.locator('video').evaluate((video) => video.readyState)).toBeGreaterThanOrEqual(2);
    await swipeReviewMedia(page, true, '.worker-review-option video');
    await expect(dialog.getByRole('button', { name: 'View option A' })).toHaveAttribute('aria-pressed', 'true');
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await swipeReviewMedia(page, false, '.worker-review-option img');
  await expect(dialog.getByRole('button', { name: 'View option B' })).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => dialog.locator('video').evaluate((video) => video.readyState)).toBeGreaterThanOrEqual(2);
  await swipeReviewMedia(page, false, '.worker-review-option video');
  await expect(dialog.getByRole('button', { name: 'View option C' })).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => dialog.locator('audio').evaluate((audio) => audio.duration)).toBeGreaterThan(1);
  const optionStill = testInfo.outputPath('review-option-c.png');
  await page.screenshot({ path: optionStill });
  await testInfo.attach('review-option-c', { path: optionStill, contentType: 'image/png' });
  await dialog.getByRole('button', { name: 'View option B' }).click();
  await dialog.getByRole('button', { name: 'Pick B: B' }).click();
  const choiceNote = page.getByRole('dialog', { name: 'Pick B: B' });
  await choiceNote.getByRole('textbox').fill('Keep blue');
  await choiceNote.getByRole('button', { name: 'Send choice' }).click();
  await expect.poll(() => choiceAnswer).toMatchObject({ option_id: 'b', review: { notes: 'Keep blue' } });
});

// Ticket 2155: game selection carries no standalone sound button, only the menu.
test('shows no sound button on game selection', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  await installGamesMenuApi(page);
  await page.goto('/all?test');
  await expect(page.getByRole('button', { name: 'Menu', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /^(Mute|Unmute)$/ })).toHaveCount(0);
});

test('opens the play route from a build toast', async ({ page, hasTouch }) => {
  await installAuthRoutes(page, { signedIn: true });
  await installGamesMenuApi(page);
  const forest = {
    id: 'g_forest',
    ownerId: 'u1',
    title: 'Forest road',
    slug: 'forest-road',
    visibility: 'private',
    canEdit: true,
    repo: null,
    createdAt: '2026-11-03T17:00:00.000Z',
  };
  await page.route('**/api/v1/games/resolve/g_forest', (route) => json(route, { game: forest }));
  await page.route('**/api/v1/games/g_forest', (route) => json(route, forest));
  await page.route('**/api/v1/games/g_forest/play', (route) => json(route, { played: true }));
  await page.route('**/api/v1/notifications/stream', (route) =>
    route.fulfill({
      contentType: 'text/event-stream',
      body: 'retry: 60000\nevent: build.done\ndata: {"body":"Forest road","data":{"firstPlayableGameId":"g_forest"}}\n\n',
    }),
  );
  await page.goto(`/all?test&spotlight=${gameId}`);
  await expect(page.locator('.games-spotlight')).toBeVisible();
  const play = page.getByRole('button', { name: 'Play Forest road' });
  const playRecorded = page.waitForResponse('**/api/v1/games/g_forest/play');
  if (hasTouch) await play.tap();
  else await play.press('Enter');
  await expect(page).toHaveURL(/\/g\/g_forest\?mode=play$/);
  await expect(page.locator('.game-screen.is-playing')).toBeVisible();
  expect((await playRecorded).ok()).toBe(true);
  await expect(play).toHaveCount(0);
});

test('updates the worker tracker without a reload', async ({ page }, testInfo) => {
  testInfo.setTimeout(90_000);
  await installAuthRoutes(page, { signedIn: true });
  await stubBrandArt(page);
  await installGamesMenuApi(page);
  let percent = 40;
  let complete = false;
  await page.route('**/api/v1/games/*/workers', (route) =>
    route.fulfill({
      json: {
        workers: complete
          ? []
          : [
              {
                ticket: '211',
                title: 'Moon gate',
                percent,
                etaSeconds: 10,
                phase: 'Building',
                startedAt: '2026-11-01T00:00:00Z',
              },
            ],
        cursor: complete ? 11 : 10,
        completed: complete ? [{ ticket: '211', seq: 11, at: '2026-11-01T00:00:01Z' }] : [],
      },
    }),
  );
  await page.goto('/all');
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('button', { name: 'Activity', exact: true }).click();
  const builds = page.getByRole('region', { name: 'Activity' });
  await expect(builds.getByText('40%', { exact: true })).toBeVisible();
  percent = 80;
  await expect(builds.getByText('80%', { exact: true })).toBeVisible({ timeout: 15_000 });
  const row = builds.getByRole('button', { name: /Moon gate/ });
  await expect(row).toBeVisible();
  await row.click();
  await expect(row).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByText('Building', { exact: true })).toBeVisible();
  await capturePhone(page, testInfo, 'worker-builds-expanded');
  await page.getByRole('button', { name: 'Close activity' }).click();
  complete = true;
  await expect(page.getByText('Moon gate is ready')).toHaveCount(0);
  await page.getByRole('button', { name: 'Activity', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Activity' }).getByText('Moon gate is ready')).toBeVisible({
    timeout: 15_000,
  });
});

test('does not show a menu on the title', async ({ page }, testInfo) => {
  testInfo.setTimeout(90_000);
  await installAuthRoutes(page);
  await stubBrandArt(page);
  await stubTown(page);
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Menu' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Start' })).toBeVisible();
  await capturePhone(page, testInfo, 'title-no-menu');
});

test('shows the active build ring and contextual build in the games menu', async ({ page }, testInfo) => {
  testInfo.setTimeout(90_000);
  await installAuthRoutes(page, { signedIn: true });
  await stubBrandArt(page);
  await installGamesMenuApi(page, blobsDecisions().slice(1));
  await page.goto('/all');

  const trigger = page.getByRole('button', { name: 'Menu', exact: true });
  await expect(trigger).toHaveAttribute('data-building', 'true');
  await expect(page.locator('.studio-menu-control [role="status"]')).toHaveText('Building Moon Vault');
  await expect(trigger.locator('.studio-menu-badge')).toBeVisible();
  await capturePhone(page, testInfo, 'games-menu-building');

  await trigger.click();
  await capturePhone(page, testInfo, 'games-menu-open');
  await page.getByRole('button', { name: 'Activity', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Moon Vault builds' })).toBeVisible();
  const jobBar = page.getByRole('button', { name: /Add the moon gate.*Active.*Building the moon gate.*42%/ });
  await expect(jobBar).toBeVisible();
  await expect(page.getByRole('button', { name: 'Pause Add the moon gate' })).toBeVisible();
  await expect(page.locator('.bug-fab')).toHaveCount(0);
  await capturePhone(page, testInfo, 'games-menu-builds');

  // A job bar opens that ticket's conversation over the screen instead of leaving it (#478).
  await jobBar.click();
  await expect(page).toHaveURL(/\/all/);
  await expect(page.getByRole('dialog', { name: 'Add the moon gate' })).toBeVisible();
  await capturePhone(page, testInfo, 'games-menu-conversation');
});

// Open decisions remain available in the menu without a count on the sound control.
test('counts the open decisions and walks through each one from the menu', async ({ page }, testInfo) => {
  testInfo.setTimeout(90_000);
  await installAuthRoutes(page, { signedIn: true });
  await stubBrandArt(page);
  const answered = await installGamesMenuApi(page, blobsDecisions());
  await page.goto('/all');

  const trigger = page.getByRole('button', { name: 'Menu', exact: true });
  await expect(trigger.locator('.studio-menu-badge')).toBeVisible();
  await expect(trigger).toHaveAttribute('data-blocking', 'true');
  await capturePhone(page, testInfo, 'decisions-badge');

  await trigger.click();
  await page.getByRole('button', { name: 'Tasks, 3 open' }).click();
  const topics = page.getByRole('dialog', { name: 'Tasks' });
  await expect(topics).toContainText('Which colours should the blobs be?');
  await expect(topics).toContainText('How should a jump feel?');
  await expect(topics).toContainText('How long should a level be?');
  await capturePhone(page, testInfo, 'decisions-menu');

  await page.getByRole('button', { name: /^Which colours should the blobs be/ }).click();
  await expect(page.getByRole('dialog', { name: 'Blob colours' })).toBeVisible();
  await capturePhone(page, testInfo, 'decisions-deck-1');
  await page.getByRole('button', { name: 'Pastel' }).click();
  await page.getByRole('button', { name: 'Next decision' }).click();

  await expect(page.getByRole('dialog', { name: 'Jump feel' })).toBeVisible();
  await page.getByRole('button', { name: 'Snappy' }).click();
  await capturePhone(page, testInfo, 'decisions-deck-next');
  await page.getByRole('button', { name: 'Next decision' }).click();

  await expect(page.getByRole('dialog', { name: 'Level length' })).toBeVisible();
  await page.getByRole('button', { name: 'One minute' }).click();
  await expect(page.getByRole('dialog', { name: 'Level length' })).toHaveCount(0);
  expect(answered).toEqual([
    { decision: 'd_blobs_1', option: 'o2' },
    { decision: 'd_blobs_2', option: 'o2' },
    { decision: 'd_blobs_3', option: 'o1' },
  ]);
  await capturePhone(page, testInfo, 'decisions-done');
});

test('opens Resources from game select and returns to the library', async ({ page }, testInfo) => {
  testInfo.setTimeout(90_000);
  await installAuthRoutes(page, { signedIn: true });
  await stubBrandArt(page);
  await installGamesMenuApi(page);
  await page.goto(`/all?spotlight=${gameId}`);

  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await capturePhone(page, testInfo, 'games-menu-energy');
  await page.getByRole('button', { name: /^Minerals .*Gas/ }).click();
  await expect(page).toHaveURL(/\/settings\/energy\?from=games$/);
  await expect(page.getByRole('heading', { name: 'Resources' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Moon Vault/ })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open Game Maker' })).toBeHidden();
  const back = page.getByRole('button', { name: 'Back', exact: true });
  const menu = page.getByRole('button', { name: 'Menu', exact: true });
  const header = page.locator('.settings-glass-header');
  const menuBox = await menu.boundingBox();
  const backBox = await back.boundingBox();
  const headerBox = await header.boundingBox();
  expect(menuBox).toMatchObject({ width: 44, height: 44, y: backBox?.y });
  expect(menuBox!.x + menuBox!.width).toBeCloseTo(headerBox!.x + headerBox!.width);
  await menu.focus();
  await menu.press('Space');
  await expect(page.getByRole('dialog', { name: 'Menu', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toBeFocused();
  await capturePhone(page, testInfo, 'settings-energy');
  await back.click();
  await expect(page).toHaveURL((url) => url.pathname === '/all' && url.searchParams.get('spotlight') === gameId);
});

// The prototype header keeps sound and builds visible; menu actions open beneath them.
for (const [orientation, viewport] of [
  ['portrait', { width: 390, height: 844 }],
  ['landscape', { width: 844, height: 390 }],
] as const) {
  test(`keeps the menu usable in ${orientation}`, async ({ page, isMobile }, testInfo) => {
    testInfo.setTimeout(90_000);
    test.skip(!isMobile, 'phone layout acceptance path');
    await page.setViewportSize(viewport);
    await installAuthRoutes(page, { signedIn: true });
    await stubBrandArt(page);
    await installGamesMenuApi(page, blobsDecisions().slice(1));
    await page.goto('/all');

    const trigger = page.getByRole('button', { name: 'Menu', exact: true });
    await expect(trigger).toHaveAttribute('data-building', 'true');
    await capturePhone(page, testInfo, `${orientation}-closed`);

    await trigger.click();
    const menu = page.getByRole('dialog', { name: 'Menu' });
    await expect(menu.getByRole('button', { name: 'Tasks, 2 open' })).toBeVisible();
    await expect(menu.getByRole('button', { name: 'Activity', exact: true })).toBeVisible();
    await capturePhone(page, testInfo, `${orientation}-open`);

    await page.getByRole('button', { name: 'Activity', exact: true }).click();
    await expect(page.getByRole('group', { name: 'Moon Vault builds' })).toBeVisible();
    await capturePhone(page, testInfo, `${orientation}-building`);
  });
}

// Ticket 2155: the editor menu opens each game tool in place; branch work lives with Versions.
test('opens game tools from the editor menu', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page);
  await page.goto('/g/game?mode=edit');
  await page.getByRole('button', { name: 'Menu' }).click();
  const menu = page.getByRole('dialog', { name: 'Menu' });
  await menu.getByRole('button', { name: /^Versions/ }).click();
  await menu.getByRole('button', { name: /^Other versions/ }).click();
  await expect(menu.getByRole('link', { name: 'Manage versions' })).toBeVisible();
  await expect(page).toHaveURL(/mode=edit/);
  await menu.getByRole('button', { name: 'Back' }).click();
  await expect(menu.getByRole('button', { name: /^Activity/ })).toBeVisible();
});

test('keeps the phone menu row clear of style media', async ({ page, isMobile }, testInfo) => {
  testInfo.setTimeout(90_000);
  test.skip(!isMobile, 'phone layout acceptance path');
  await installAuthRoutes(page, { signedIn: true });
  await installNewRoutes(page);
  await page.route('**/api/v1/me', (route) =>
    json(route, { user: { id: 'u1' }, platformRole: 'none', capability: 'creator' }),
  );
  await page.goto('/new?test&step=family');
  await page.waitForFunction(() => window.__ogmHost?.get('new') !== undefined);
  await page.getByRole('button', { name: 'Isometric' }).dispatchEvent('click');

  const menu = page.getByRole('button', { name: 'Menu', exact: true });
  const media = page.locator('.new-style-track');
  await expect(media).toHaveCount(2);
  const [menuBox, mediaTop] = await Promise.all([
    menu.evaluate((element) => element.getBoundingClientRect().toJSON()),
    media.evaluateAll((elements) => Math.min(...elements.map((element) => element.getBoundingClientRect().top))),
  ]);

  expect(menuBox.bottom).toBeLessThanOrEqual(mediaTop);
  await capturePhone(page, testInfo, 'new-style-menu-row');
});

async function installGamesMenuApi(page: Page, decisions: ReturnType<typeof blobsDecisions> = []) {
  const open = [...decisions];
  const answered: Array<{ decision: string; option: string }> = [];
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/v1/me/commands') return json(route, { commands: open, sessions: [] });
    if (url.pathname === '/api/v1/me/core-commands') return json(route, { commands: [], targets: [] });
    const answer = /^\/api\/v1\/games\/[^/]+\/commands\/([^/]+)\/answer$/.exec(url.pathname);
    if (answer && route.request().method() === 'POST') {
      const { option_id: option } = route.request().postDataJSON() as { option_id: string };
      answered.push({ decision: answer[1]!, option });
      open.splice(
        open.findIndex((candidate) => candidate.decision_id === answer[1]),
        1,
      );
      return json(route, { status: 'answered', decision_id: answer[1], option_id: option });
    }
    if (url.pathname === '/api/v1/notifications/stream') {
      return route.fulfill({ contentType: 'text/event-stream', body: 'retry: 60000\n\n' });
    }
    if (url.pathname === '/api/v1/games') {
      return json(route, {
        games: [
          {
            id: gameId,
            ownerId: 'u1',
            title: 'Moon Vault',
            repo: null,
            createdAt: '2026-11-03T17:00:00.000Z',
          },
        ],
      });
    }
    if (url.pathname === '/api/v1/jobs' && url.searchParams.has('gameId')) return json(route, { jobs: [runningJob] });
    if (url.pathname === '/api/v1/jobs' && url.searchParams.get('state') === 'active') {
      return json(route, { jobs: [runningJob] });
    }
    if (url.pathname.endsWith('/branches')) {
      return json(route, { branches: [{ id: 'main', name: 'main', latestBuildId: 'build-1' }] });
    }
    if (/^\/api\/v1\/games\/[^/]+\/commands$/.test(url.pathname)) return json(route, { commands: [] });
    if (/^\/api\/v1\/games\/[^/]+\/workers$/.test(url.pathname)) return json(route, { workers: [] });
    if (url.pathname.endsWith('/chat/messages')) return json(route, { messages: [], last_seq: 0 });
    if (url.pathname.endsWith('/chat')) return route.fulfill({ contentType: 'text/event-stream', body: ': open\n\n' });
    if (url.pathname.endsWith('/commands/budget')) return json(route, { used: 0, max: 3 });
    if (url.pathname === '/api/v1/me')
      return json(route, { user: { id: 'u1' }, platformRole: 'none', capability: 'creator' });
    if (url.pathname === '/api/v1/energy') return json(route, energyView);
    if (url.pathname === '/api/v1/energy/resources')
      return json(route, {
        meters: {
          minerals: { usedPercent: 40, resetsAt: '2026-11-09T08:00:00.000Z', period: 'Weekly', basis: 'reported' },
          gas: { usedPercent: null, resetsAt: null, period: null, basis: 'unknown' },
        },
        attribution: {
          minerals: {
            startsAt: '2026-11-02T08:00:00.000Z',
            resetsAt: '2026-11-09T08:00:00.000Z',
            basis: 'estimate',
          },
          gas: { basis: 'unknown' },
          unassigned: { mineralsPercent: null, gasPercent: null },
        },
        games: [
          {
            id: gameId,
            slug: 'moon-vault',
            title: 'Moon Vault',
            imageUrl: null,
            mineralsPercent: 100,
            gasPercent: null,
            active: [],
            previous: [],
          },
        ],
      });
    return json(route, { error: 'not_mocked', path: url.pathname }, 404);
  });
  return answered;
}

async function stubTown(page: Page) {
  await page.route('**/town/index.html*', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><body style="margin:0;background:#504945"></body>',
    }),
  );
  await page.route('**/town/models/bake/poster-*', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="390" height="844"><rect width="100%" height="100%" fill="#504945"/></svg>',
    }),
  );
}

async function stubBrandArt(page: Page) {
  const logo = await readFile(new URL('../../site/public/hero/logo.webp', import.meta.url));
  await page.route(/\/art\/logo\.webp$/, (route) => route.fulfill({ contentType: 'image/webp', body: logo }));
}

async function capturePhone(page: Page, testInfo: TestInfo, name: string) {
  if (testInfo.project.name !== 'phone') return;
  await page.waitForTimeout(200);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const path = testInfo.outputPath(`${name}.png`);
  const session = await page.context().newCDPSession(page);
  try {
    const { data } = await session.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    await writeFile(path, Buffer.from(data, 'base64'));
  } finally {
    await session.detach();
  }
  await testInfo.attach(name, { path, contentType: 'image/png' });
}

async function json(route: Route, body: unknown, status = 200) {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}
