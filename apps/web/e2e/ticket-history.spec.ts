import { expect, test } from '@playwright/test';
import { authenticatedJson, installAuthRoutes } from './fixtures/auth-routes';
import { gameId } from './support/ticket-detail-fixtures';
import { installApi } from './support/ticket-detail-api';

test.use({ serviceWorkers: 'block' });

test('keeps pending and picked decisions in the ticket conversation history', async ({ page, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'the history stills use the phone viewport');
  await page.setViewportSize({ width: 390, height: 844 });
  await installAuthRoutes(page, { signedIn: true });
  await installApi(page, { hasFiledJob: false });
  const mediaUrl = new URL(`/blobs/sha256/${'a'.repeat(64)}`, baseURL).href;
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
      {
        id: 'blue',
        label: 'Blue forest',
        media: {
          url: mediaUrl,
          width: 480,
          height: 270,
          kind: 'image',
        },
      },
      {
        id: 'gold',
        label: 'Golden forest',
        media: {
          url: mediaUrl,
          width: 480,
          height: 270,
          kind: 'image',
        },
      },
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
  let answered = false;
  await page.route(`**/api/v1/games/${gameId}/commands`, (route) =>
    authenticatedJson(route, { commands: answered ? [] : [command] }),
  );
  await page.route(`**/api/v1/games/${gameId}/commands/forest-decision/answer`, (route) => {
    answered = true;
    return authenticatedJson(route, { status: 'answered' });
  });
  await page.route(`**/api/v1/games/${gameId}/reviews`, (route) =>
    authenticatedJson(route, {
      reviews: answered
        ? [
            {
              ...previous,
              id: 'new-answer',
              title: command.title,
              question: command.question,
              option_id: 'blue',
              likes: [{ option_id: 'blue', label: 'Blue forest' }],
              at: '2026-11-17T12:00:00Z',
            },
            previous,
          ]
        : [previous],
    }),
  );
  await page.goto(`/all/activity?game=${gameId}`);
  await page.getByRole('button', { name: 'Timeline' }).click();
  await page.getByRole('button', { name: /^Forest backdrop,/ }).click();
  const conversation = page.getByRole('dialog', { name: 'Forest backdrop' });
  const pending = conversation.getByRole('region', { name: command.title });
  await expect(pending).toHaveAttribute('data-decision-pending');
  await expect(pending).toHaveCSS('border-color', 'rgb(255, 145, 51)');
  await pending.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath('pending.png'), scale: 'css' });
  await pending.getByRole('button', { name: 'Pick A: Blue forest' }).click();
  await page.getByRole('dialog', { name: 'Blue forest' }).getByRole('button', { name: 'Send choice' }).click();
  const choice = conversation.getByText('Picked Blue forest');
  await expect(choice).toHaveCSS('background-color', 'rgb(148, 215, 66)');
  await expect(choice.locator('xpath=ancestor::*[contains(@class, "worker-review-answered")]')).toContainText(
    command.question,
  );
  await expect(conversation.getByText('Picked Golden forest')).toBeVisible();
  await choice.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath('decided.png'), scale: 'css' });
});
