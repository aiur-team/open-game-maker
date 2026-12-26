import { expect, test, type Page } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installBuildRoutes, job, json, message, openBuildChat } from './support/build-chat-fixtures';
import { installGameApi } from './support/mock-game-api';

test.use({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });

/** A chat longer than the screen. */
async function installLongChat(page: Page) {
  const posts: unknown[] = [];
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page);
  await installBuildRoutes(page, { posts });
  const events = Array.from({ length: 24 }, (_, index) => {
    const id = `m_${String(index).padStart(2, '0')}`;
    const text = `Message ${index}: moonlight now falls through the door.`;
    const value = message(id, 'text', { actor: index % 2 ? 'agent' : 'creator', text });
    return `id: ${index + 1}\nevent: message\ndata: ${JSON.stringify(value)}\n\n`;
  });
  await page.route('**/api/v1/jobs/*/chat*', (route) =>
    route.request().method() === 'POST'
      ? route.fallback()
      : route.fulfill({ contentType: 'text/event-stream', body: events.join('') }),
  );
  return posts;
}

/* The page lay over the chat: Playwright called it visible, and a person saw nothing and lost what he typed. */
for (const path of ['versions', 'releases'])
  test(`a chat opened on ${path} while it loads lies over the page, keeps its text and sends it`, async ({ page }) => {
    const posts = await installLongChat(page);
    let load!: () => void;
    const loaded = new Promise<void>((resolve) => (load = resolve));
    await page.route(`**/api/v1/games/game/${path === 'versions' ? 'branches' : 'releases'}`, async (route) => {
      await loaded;
      await route.fallback();
    });
    await page.goto(`/g/game/${path}?mode=play&test`);
    await expect(page.locator('.versioning-screen')).toBeVisible();
    await openBuildChat(page);
    const chat = page.locator('.build-chat-dock');
    const box = chat.locator('aiur-composer').getByRole('textbox');
    // A click fails when something else lies over its target.
    await box.click({ timeout: 10_000 });
    await box.fill('Make the door red');
    const answered = page.waitForResponse((response) =>
      response.url().endsWith(path === 'versions' ? '/branches' : '/releases'),
    );
    load();
    await answered;
    await expect(box).toHaveValue('Make the door red');
    await chat.getByRole('button', { name: 'Send', exact: true }).click();
    await expect.poll(() => posts).toEqual([expect.objectContaining({ text: 'Make the door red' })]);
  });

// The browser keeps a reader's place when a line above him shrinks, by moving the list up. At the newest message that
// is no reader scrolling back, so the chat must go on following.
test('a chat at its newest message stays there when a line above shrinks as a new one arrives', async ({ page }) => {
  await installLongChat(page);
  // A task's chat turns the browser's behaviour off already; one without a ticket, as the game's own chat, does not.
  await page.route('**/api/v1/jobs?gameId=*', (route) =>
    json(route, { jobs: [{ ...job, aiurIssueNumber: undefined }] }),
  );
  await page.goto('/all?test');
  await openBuildChat(page);
  const log = page.locator('.build-chat-dock').getByRole('log');
  await expect(log.getByText('Message 23:')).toBeInViewport();
  const left = await log.evaluate(async (list) => {
    const line = document.createElement('p');
    line.style.cssText = 'flex: none; height: 100px';
    list.querySelector<HTMLElement>('.build-chat-row')!.style.display = 'none';
    list.append(line);
    for (let frame = 0; frame < 4; frame++) await new Promise(requestAnimationFrame);
    return list.scrollHeight - list.scrollTop - list.clientHeight;
  });
  expect(left).toBeLessThanOrEqual(1);
  await expect(log.getByRole('button', { name: 'Scroll to latest message' })).toHaveCount(0);
});
