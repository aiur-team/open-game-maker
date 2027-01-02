import { expect, test } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { job, jobId, message } from './support/build-chat-fixtures';
import { installGameApi } from './support/mock-game-api';

test.use({ serviceWorkers: 'block' });

/* The fixture game declares no editor: it has Play and the chat. */
test('composer: Ask for a change sends an edit request and opens the conversation', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page);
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
  await page.goto('/g/game?mode=edit&test');
  /* The editor opens with Edit pressed, as on the board. */
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const composer = page.getByRole('textbox', { name: 'Ask for a change' });
  await composer.fill('Make the goblins faster');
  await composer.press('Enter');
  await expect.poll(() => created).toEqual([expect.objectContaining({ gameId: 'game', branchId: 'main' })]);
  await expect(page.locator('#edit-chat')).not.toHaveClass(/library-composer/u);
  await expect(page.locator('#edit-chat')).toBeVisible();
});
