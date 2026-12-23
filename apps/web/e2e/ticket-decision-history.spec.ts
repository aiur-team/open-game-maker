import { expect, test, type Locator, type Page } from '@playwright/test';
import { authenticatedJson, installAuthRoutes } from './fixtures/auth-routes';
import { expectSameInEveryTheme } from './support/themes';
import { gameId, installApi } from './support/ticket-detail-fixtures';

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

test('keeps pending and picked decisions in the ticket conversation history', async ({ page, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'the history stills use the phone viewport');
  await page.setViewportSize({ width: 390, height: 844 });
  await installAuthRoutes(page, { signedIn: true });
  await installApi(page, { hasFiledJob: false });
  const { command, answerRequests } = await installAnswerRoutes(page, baseURL);
  await page.goto(`/all/activity?game=${gameId}`);
  await page.getByRole('button', { name: 'Timeline' }).click();
  await page.getByRole('button', { name: /^Forest backdrop,/ }).click();
  const conversation = page.getByRole('dialog', { name: 'Forest backdrop' });
  const pending = conversation.getByRole('article', { name: command.question });
  await expect(pending).toHaveClass(/\brv\b/);
  /* The board's thread starts 14px in and clips its cards there; its glows sit behind it. */
  const thread = conversation.locator('.thread.history-thread');
  await expect(thread).toHaveCSS('padding', '4px 2px 6px');
  expect((await thread.boundingBox())!.x).toBeGreaterThanOrEqual(12);
  await expect(conversation.locator('.glows > i')).toHaveCount(4);
  await expect(pending.getByRole('button', { name: 'Open A: Blue forest' })).toHaveClass(/\bchoice\b/);
  await expect(conversation.locator('.fixbar .cfold')).toHaveCSS('transition-duration', '0s');
  await expect(conversation.locator('.fixbar .cfold')).toHaveAttribute('aria-hidden', 'true');
  await expectEarlierReviewHeight(thread);
  await pending.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath('pending.png'), scale: 'css' });
  const fold = pending.getByRole('button', { name: 'Collapse review' });
  await expect(fold).toHaveAttribute('aria-expanded', 'true');
  await fold.click();
  await expect(pending.getByRole('button', { name: 'Open review' })).toHaveAttribute('aria-expanded', 'false');
  await expect(conversation.locator('aiur-composer')).toBeVisible();
  await pending.getByRole('button', { name: 'Open review' }).click();
  await verifyReply(conversation, pending);
  await verifyChoice(page, pending);
  await submitAndRetry(pending);
  const choice = conversation.locator('.past .pill.done').filter({ hasText: 'Blue forest' });
  await expect(choice).toHaveCSS('background-color', 'rgb(148, 215, 66)');
  await expect(choice).toHaveCSS('height', '24px');
  await expect(choice).toHaveCSS('padding', '0px 10px');
  await expect(choice).toHaveText('Blue forest');
  await expect(choice.locator('xpath=ancestor::*[contains(concat(" ", @class, " "), " past ")]')).toContainText(
    command.question,
  );
  await expect(conversation.locator('.past .pill.done').filter({ hasText: 'Golden forest' })).toBeVisible();
  expect(answerRequests).toHaveLength(2);
  expect(answerRequests[0]).toEqual(answerRequests[1]);
  await choice.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath('decided.png'), scale: 'css' });
});

test('keeps a long review dock usable in landscape', async ({ page, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'the review dock uses the phone layout in landscape');
  await page.setViewportSize({ width: 844, height: 390 });
  await installAuthRoutes(page, { signedIn: true });
  await installApi(page, { hasFiledJob: false });
  await installReplyRoutes(page);
  const media = {
    url: new URL(`/blobs/sha256/${'a'.repeat(64)}`, baseURL).href,
    width: 480,
    height: 270,
    kind: 'image',
  };
  await page.route(`**/api/v1/games/${gameId}/commands`, (route) =>
    authenticatedJson(route, {
      commands: [
        {
          job_id: null,
          ticket: '12',
          title: 'Forest direction',
          command_id: 'long-direction',
          decision_id: 'long-decision',
          version: 1,
          question: 'Which forest should we build?',
          blocking: true,
          opened_at: '2026-11-17T11:00:00Z',
          options: Array.from({ length: 12 }, (_, index) => ({
            id: `option-${index}`,
            label: `Forest ${index + 1}`,
            media,
          })),
        },
      ],
    }),
  );
  await page.goto(`/all/activity?game=${gameId}`);
  await page.getByRole('button', { name: 'Timeline' }).click();
  await page.getByRole('button', { name: /^Forest backdrop,/ }).click();
  const pending = page.getByRole('article', { name: 'Which forest should we build?' });
  const fold = pending.getByRole('button', { name: 'Collapse review' });
  await expect(fold).toBeInViewport({ ratio: 1 });
  const body = pending.locator('.rv-clip');
  await expect.poll(() => body.evaluate((element) => element.scrollHeight - element.clientHeight)).toBeGreaterThan(0);
  await body.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await expect(pending.getByRole('textbox', { name: 'Review note' })).toBeInViewport({ ratio: 1 });
  await expect(fold).toBeInViewport({ ratio: 1 });
});

test('looks the same in every theme', async ({ page, baseURL }, testInfo) => {
  if (testInfo.project.name === 'desktop') await page.setViewportSize({ width: 1440, height: 900 });
  await installAuthRoutes(page, { signedIn: true });
  await installApi(page, { hasFiledJob: false });
  const { command } = await installAnswerRoutes(page, baseURL);
  await page.goto(`/all/activity?game=${gameId}`);
  await page.getByRole('button', { name: 'Timeline' }).click();
  await page.getByRole('button', { name: /^Forest backdrop,/ }).click();
  const conversation = page.getByRole('dialog', { name: 'Forest backdrop' });
  const pending = conversation.getByRole('article', { name: command.question });
  await expect(pending).toBeVisible();
  await expect(conversation.locator('.past-w').first()).toBeVisible();
  await expectSameInEveryTheme(page, conversation);
  await pending.getByRole('button', { name: 'Open A: Blue forest' }).click();
  await expectSameInEveryTheme(page, page.getByRole('dialog', { name: 'Blue forest' }));
});

async function installAnswerRoutes(page: Page, baseURL?: string) {
  const mediaUrl = new URL(`/blobs/sha256/${'a'.repeat(64)}`, baseURL).href;
  const media = { url: mediaUrl, width: 480, height: 270, kind: 'image' };
  const command = {
    job_id: null,
    ticket: '12',
    title: 'Forest direction',
    command_id: 'forest-direction',
    decision_id: 'forest-decision',
    version: 2,
    question: 'Which forest should we build?',
    blocking: true,
    opened_at: '2026-11-17T11:00:00Z',
    options: [
      { id: 'blue', label: 'Blue forest', media },
      { id: 'gold', label: 'Golden forest', media },
    ],
  };
  const previous = {
    id: 'earlier-answer',
    game_id: gameId,
    job_id: null,
    ticket: '12',
    title: 'Earlier direction',
    question: 'Which earlier direction?',
    command_id: command.command_id,
    decision_id: command.decision_id,
    option_id: 'gold',
    likes: [{ option_id: 'gold', label: 'Golden forest' }],
    dislikes: [],
    notes: null,
    at: '2026-11-17T10:00:00Z',
  };
  await installReplyRoutes(page);
  let answeredAt: string | undefined;
  let answeredNote: string | null = null;
  const answerRequests: unknown[] = [];
  await page.route(`**/api/v1/games/${gameId}/commands`, (route) =>
    authenticatedJson(route, { commands: answeredAt ? [] : [command] }),
  );
  await page.route(`**/api/v1/games/${gameId}/commands/forest-decision/answer`, (route) => {
    const answer = route.request().postDataJSON() as { review: { notes?: string } };
    answerRequests.push(answer);
    if (answerRequests.length === 1)
      return route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"offline"}' });
    answeredAt = new Date().toISOString();
    answeredNote = answer.review.notes ?? null;
    return authenticatedJson(route, { status: 'answered' });
  });
  await page.route(`**/api/v1/games/${gameId}/reviews`, (route) =>
    authenticatedJson(route, {
      reviews: answeredAt
        ? [
            {
              ...previous,
              id: 'new-answer',
              title: command.title,
              question: command.question,
              option_id: 'blue',
              likes: [{ option_id: 'blue', label: 'Blue forest' }],
              notes: answeredNote,
              at: answeredAt,
            },
            previous,
          ]
        : [previous],
    }),
  );
  return { command, answerRequests };
}

async function submitAndRetry(pending: Locator) {
  await pending.getByRole('button', { name: 'A, thumbs up' }).click();
  const again = pending.getByRole('button', { name: 'Ask for another round' });
  const note = pending.getByRole('textbox', { name: 'Review note' });
  await again.click();
  await note.fill('A little brighter');
  await expect(again).toHaveAttribute('aria-pressed', 'true');
  const send = pending.getByRole('button', { name: 'Send review' });
  await send.click();
  await expect(pending.getByRole('alert')).toContainText('That answer did not send');
  await expect(note).toHaveValue('A little brighter');
  await expect(pending.getByRole('button', { name: 'A, thumbs up' })).toHaveAttribute('aria-pressed', 'true');
  await send.evaluate((button: HTMLButtonElement) => {
    button.click();
    button.click();
  });
}

async function installReplyRoutes(page: Page) {
  const messages = [
    ...Array.from({ length: 8 }, (_, index) => ({
      id: `forest-update-${index}`,
      text: `Forest update ${index + 1}. We are checking the road, trees and background together.`,
      at: `2026-11-17T10:${String(index + 1).padStart(2, '0')}:00Z`,
    })),
    { id: 'forest-note', text: 'The first forest still is ready.', at: '2026-11-17T10:30:00Z' },
  ];
  await page.route(`**/api/v1/games/${gameId}/tickets/12/conversation`, (route) => {
    if (route.request().method() === 'POST') {
      const sent = route.request().postDataJSON() as { id: string; text: string };
      messages.push({ ...sent, actor: 'creator', at: '2026-11-17T11:01:00Z' } as (typeof messages)[number]);
      return authenticatedJson(route, { status: 'sent' });
    }
    return authenticatedJson(route, { workerUnavailable: false, messages });
  });
}
async function expectEarlierReviewHeight(thread: Locator) {
  const earlier = thread.locator('.past-w').filter({ hasText: 'Which earlier direction?' });
  await expect(earlier).toHaveCount(1);
  await expect.poll(async () => (await earlier.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(68);
}
async function verifyReply(conversation: Locator, pending: Locator) {
  const reply = conversation
    .locator('.mrow')
    .filter({ hasText: 'The first forest still is ready.' })
    .getByRole('button', { name: 'Reply to this message' });
  const target = (await reply.boundingBox())!;
  expect(target.width).toBeGreaterThanOrEqual(44);
  expect(target.height).toBeGreaterThanOrEqual(44);
  await reply.click();
  await expect(pending.getByRole('button', { name: 'Open review' })).toBeVisible();
  await expect(conversation.getByRole('button', { name: 'Cancel reply' })).toBeVisible();
  const composer = conversation.locator('aiur-composer');
  await composer.locator('textarea').fill('Could you brighten the forest?');
  await composer.getByRole('button', { name: 'Send' }).click();
  await expect(conversation.getByText('Could you brighten the forest?', { exact: true })).toBeVisible();
  await expect(conversation.getByRole('button', { name: 'Show what this answers' })).toBeVisible();
  await conversation.getByRole('button', { name: 'Show what this answers' }).click();
  await pending.getByRole('button', { name: 'Open review' }).click();
}
async function verifyChoice(page: Page, pending: Locator) {
  await pending.getByRole('button', { name: 'Open A: Blue forest' }).click();
  const viewer = page.getByRole('dialog', { name: 'Blue forest' });
  await expect(viewer.getByRole('button', { name: 'A, thumbs up' })).toBeVisible();
  await viewer.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByRole('dialog', { name: 'Golden forest' })).toBeVisible();
  await page.getByRole('button', { name: 'Close', exact: true }).last().click();
}
