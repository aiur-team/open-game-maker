import { expect, test, type Page } from '@playwright/test';

import { job as fixture } from './support/build-chat-fixtures';
import { openShell } from './support/editor-shell';

// #3895: what happened to the creator's tasks must show in the editor's chat.
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
test.skip(({ isMobile }) => isMobile, 'each test sets its own viewport');
// This chat is selected at build time. Run with the private conversation enabled, as on the preview.
// eslint-disable-next-line no-restricted-properties
test.skip(process.env.VITE_PRIVATE_GAME_CONVERSATION !== '1', 'requires the private game conversation build');

const words = 'Paint the big door at the back red and make the goblins run much faster than they do now. '.repeat(2);
const sizes = [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
];
const door = { ...fixture, id: 'j_1', gameId: 'game', plan: { ...fixture.plan, title: 'Add a red door' } };
const goblins = { ...door, id: 'j_2', aiurIssueNumber: 402, plan: { ...door.plan, title: 'Speed up the goblins' } };

for (const size of sizes) {
  const at = `${size.width}x${size.height}`;

  test(`each of two running tasks opens at ${at}`, async ({ page }, info) => {
    const chat = await openChat(page, size, [door, goblins]);
    await expect(chat.getByRole('button', { name: /Building/ })).toHaveCount(1);
    /* They are in the chat's tasks, not in lines of their own (#5217). */
    await expect(chat.getByText('This needs building')).toHaveCount(0);
    await chat.getByRole('button', { name: 'Tasks', exact: true }).click();
    const running = chat.getByRole('region', { name: 'From this chat' }).getByRole('button');
    await expect(running).toHaveCount(2);
    await page.screenshot({ path: info.outputPath('two-running.png') });
    await running.filter({ hasText: door.plan.title }).click();
    await expect(chat.getByRole('heading', { name: door.plan.title })).toBeVisible();
    await chat.getByRole('button', { name: 'Back', exact: true }).click();
    await running.filter({ hasText: goblins.plan.title }).click();
    await expect(chat.getByRole('heading', { name: goblins.plan.title })).toBeVisible();
  });

  test(`a finished task opens from its line at ${at}`, async ({ page }, info) => {
    const chat = await openChat(page, size, [{ ...door, state: 'done' }]);
    const done = chat.getByRole('button', { name: /Done: Add a red door/ });
    await expect(done).toBeVisible();
    await page.screenshot({ path: info.outputPath('done.png') });
    await done.click();
    await expect(chat.getByRole('heading', { name: door.plan.title })).toBeVisible();
  });

  test(`a pasted draft keeps its last line when its box changes width at ${at}`, async ({ page, context }, info) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await openChat(page, size, []);
    const chat = page.locator('#edit-chat');
    await chat.getByRole('button', { name: 'Minimise' }).click();
    const box = page.locator('aiur-composer textarea').filter({ visible: true });
    /* Into the folded bar without a click, which would open the chat first. */
    await box.focus();
    await page.evaluate((text) => navigator.clipboard.writeText(text), words);
    await page.keyboard.press('Control+V');
    await expect(box).toHaveValue(words);
    const hidden = () => box.evaluate((el) => el.scrollHeight - el.clientHeight);
    await expect.poll(hidden).toBeLessThanOrEqual(0);
    await page.screenshot({ path: info.outputPath('pasted-bar.png') });
    /* The chat opens (narrower on a desktop), then the window narrows as a turned phone does. */
    await box.click();
    await expect(chat.getByRole('button', { name: 'Minimise' })).toBeVisible();
    await expect.poll(hidden).toBeLessThanOrEqual(0);
    await page.screenshot({ path: info.outputPath('pasted-open.png') });
    await page.setViewportSize({ width: 360, height: 800 });
    await expect.poll(hidden).toBeLessThanOrEqual(0);
    await page.screenshot({ path: info.outputPath('pasted.png') });
  });

  test(`a message to a task that failed offline stays in its box after a reload at ${at}`, async ({ page }, info) => {
    const chat = await openChat(page, size, [door]);
    await page.route(`**/api/v1/jobs/${door.id}/chat`, (route) => route.abort('internetdisconnected'));
    await chat.getByRole('button', { name: /Building/ }).click();
    await expect(chat.getByRole('heading', { name: door.plan.title })).toBeVisible();
    const box = page.locator('aiur-composer textarea').filter({ visible: true });
    await box.fill('Make it darker');
    const failed = page.waitForEvent('requestfailed', (request) => request.url().endsWith(`${door.id}/chat`));
    await box.press('Enter');
    await failed;
    await expect(box).toHaveValue('Make it darker');

    await page.reload();
    await page.locator('aiur-composer textarea').filter({ visible: true }).click();
    await chat.getByRole('button', { name: /Building/ }).click();
    await expect(box).toHaveValue('Make it darker');
    await page.screenshot({ path: info.outputPath('task-box-after-reload.png') });
  });

  test(`a message that failed offline is still there after a reload at ${at}`, async ({ page }, info) => {
    let online = false;
    const sent: { requestId: string; message: string }[] = [];
    await openChat(page, size, [], async (route) => {
      if (!online) return route.abort('internetdisconnected');
      sent.push(route.request().postDataJSON());
      return route.fulfill({ headers, json: turn(door, { ...sent.at(-1)!, jobId: null, proposal: null }) });
    });
    const box = page.locator('aiur-composer textarea').filter({ visible: true });
    await box.fill('Paint the door red');
    await box.press('Enter');
    const chat = page.locator('#edit-chat');
    await expect(chat.getByRole('button', { name: 'Retry message' })).toBeVisible();

    await page.reload();
    await page.locator('aiur-composer textarea').filter({ visible: true }).click();
    await expect(chat.getByText('Paint the door red')).toBeVisible();
    await page.screenshot({ path: info.outputPath('failed-after-reload.png') });
    online = true;
    expect(sent).toHaveLength(0);
    await chat.getByRole('button', { name: 'Retry message' }).click();
    await expect(chat.getByRole('button', { name: 'Retry message' })).toHaveCount(0);
    expect(sent).toHaveLength(1);
    await page.reload();
    await page.locator('aiur-composer textarea').filter({ visible: true }).click();
    await expect(chat.getByText('Paint the door red')).toHaveCount(0);
  });
}

const headers = { 'x-ogm-user-id': 'u1' };

function turn(task: typeof door, over: object = {}, seq = 1) {
  const at = task.createdAt;
  return {
    ...{ requestId: `request_${seq}`, id: `turn_${seq}`, seq, message: task.plan.title, sentAt: at },
    ...{ reply: 'On it.', repliedAt: at, attachments: [], admissionError: null, stopJobId: null },
    ...{ proposal: { kind: 'feature', complexity: 2, plan: task.plan }, jobId: task.id },
    ...over,
  };
}

/** The editor with its chat open over one turn for each of `tasks`. */
async function openChat(
  page: Page,
  size: { width: number; height: number },
  tasks: (typeof door)[],
  post?: Parameters<Page['route']>[1],
) {
  await page.setViewportSize(size);
  await openShell(page, 'Goblin Cellar', {
    routes: async () => {
      await page.route('**/api/v1/games/game/conversation/messages*', (route, request) => {
        if (request.method() === 'POST') return post!(route, request);
        const messages = request.url().includes('job=') ? [] : tasks.map((task, i) => turn(task, {}, i + 1));
        return route.fulfill({ headers, json: { messages, nextAfter: messages.length } });
      });
      for (const task of tasks) {
        await page.route(`**/api/v1/jobs/${task.id}`, (route) => route.fulfill({ headers, json: task }));
        await page.route(`**/api/v1/jobs/${task.id}/chat*`, (route) =>
          route.fulfill({ contentType: 'text/event-stream', body: '' }),
        );
        const reads: Record<string, object> = {
          detail: { title: task.plan.title, status: 'working', media: [], timeline: [] },
          conversation: { messages: [] },
          stills: { stills: [], pending: 0 },
          timeline: { timeline: [] },
          workflow: { workflow: null },
        };
        await page.route(`**/api/v1/games/game/tickets/${task.aiurIssueNumber}/*`, (route) =>
          route.fulfill({ json: reads[new URL(route.request().url()).pathname.split('/').at(-1)!] }),
        );
      }
    },
  });
  await page.locator('aiur-composer textarea').filter({ visible: true }).click();
  return page.locator('#edit-chat');
}
