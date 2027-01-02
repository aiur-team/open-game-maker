import { expect, test, type Page } from '@playwright/test';

import { imageId, job as fixture, messages as fixtures } from './support/build-chat-fixtures';
import { closesChat, openConversation, openShell } from './support/editor-shell';
import { gameFrame } from './support/visibility';

// #3733: a running task opened from the editor's chat came up in a window of its own over that chat, so two message
// boxes showed, and Back led to a list of builds.
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
test.skip(({ isMobile }) => isMobile, 'each test sets its own viewport');
// This chat is selected at build time. Run with the private conversation enabled, as on the preview.
// eslint-disable-next-line no-restricted-properties
test.skip(process.env.VITE_PRIVATE_GAME_CONVERSATION !== '1', 'requires the private game conversation build');

for (const size of [
  { width: 1440, height: 900 },
  { width: 1280, height: 720 },
  { width: 390, height: 844 },
]) {
  test(`a task takes the place of the chat that opened it, and gives it back, at ${size.width}x${size.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    const { chat, title, line, back, box } = await openChat(page);
    /* Key by key, because the editor has keys of its own: Space held is the hand tool. */
    await box.pressSequentially('Make the goblins faster');
    const before = await chat.boundingBox();
    await line.click();

    await expect(title).toBeVisible();
    await expect(chat.getByText('Now I am painting it red.')).toBeVisible();
    await expect(box).toHaveCount(1);
    await expect(box).toHaveAttribute('placeholder', 'Message the agent');
    await expect(page.locator('.build-chat-dock')).toHaveCount(0);
    /* The header has the task's newest picture behind its title. */
    await expect(chat.locator('.ticket-chat-header')).toHaveAttribute('style', new RegExp(imageId.slice(7)));
    /* In the panel on the right, or over the whole page of a phone, with the message box at its foot. */
    const composer = chat.locator('aiur-composer').filter({ visible: true });
    const [panel, foot] = [(await chat.boundingBox())!, (await composer.boundingBox())!];
    expect(panel.width).toBe(size.width === 390 ? 390 : 420);
    expect(panel.x + panel.width).toBeGreaterThanOrEqual(size.width - 16);
    expect(foot.y + foot.height).toBeGreaterThan(panel.y + panel.height - 40);
    await expect(back).toBeFocused();
    /* The editor under it is not drawn while the chat fills a phone, and its game goes on. */
    const editor = page.locator('.edit-workspace-game');
    await expect(editor).toHaveCSS('opacity', size.width === 390 ? '0' : '1');
    const frame = gameFrame(page)!;
    await frame.evaluate(() => new Promise((next) => requestAnimationFrame(() => requestAnimationFrame(next))));

    /* Each chat keeps its half-written message, and Escape leads back as Back does. */
    await box.pressSequentially('Paint it red');
    const file = { name: 'door.png', mimeType: 'image/png', buffer: Buffer.from('a door') };
    await composer.locator('input[type="file"]').setInputFiles(file);
    const picture = composer.locator('[part="attachment"]');
    await expect(picture).toContainText('door.png');
    await box.press('Escape');
    await expect(title).toHaveCount(0);
    await expect(line).toBeFocused();
    if (size.width === 390) expect(gameFrame(page)).toBe(frame);
    await expect(box).toHaveCount(1);
    await expect(box).toHaveValue('Make the goblins faster');
    await expect(picture).toHaveCount(0);
    expect(await chat.boundingBox()).toEqual(before);
    await page.keyboard.press('Enter');
    await expect(title).toBeVisible();
    await expect(box).toHaveValue('Paint it red');
    await expect(picture).toContainText('door.png');
    await back.click();
    await expect(line).toBeFocused();
    await expect(box).toHaveValue('Make the goblins faster');
  });
}

test('a task that finishes while its chat is open stays there, and so does what is being typed', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const { chat, title, line, back, box, finish } = await openChat(page);
  await line.click();
  await box.click();
  await page.keyboard.type('Paint it ');
  const answered = page.waitForResponse((response) => response.url().includes(`job=${job.id}`));
  finish();
  await answered;
  await page.keyboard.type('red');
  await expect(box).toHaveCount(1);
  await expect(box).toHaveValue('Paint it red');
  await expect(title).toBeVisible();

  await back.click();
  await expect(box).toHaveAttribute('placeholder', 'Ask for a change');
  await expect(line).toHaveCount(0);
  /* The line that opened the task is gone, so the chat's first control has the focus. */
  await expect(chat.getByRole('button', { name: closesChat })).toBeFocused();
});

const job = { ...fixture, id: 'j_1', gameId: 'game', plan: { ...fixture.plan, title: 'Add a red door' } };

/** The editor with its chat open, in which the creator asked for something that is being built. */
async function openChat(page: Page) {
  let state = job.state;
  await openShell(page, 'Goblin Cellar', { routes: (page) => converse(page, () => ({ ...job, state })) });
  const chat = page.locator('#edit-chat');
  const box = page.locator('aiur-composer textarea').filter({ visible: true });
  await openConversation(page);
  return {
    ...{ chat, box, finish: () => (state = 'done') },
    title: chat.getByRole('heading', { name: job.plan.title }),
    line: chat.getByRole('button', { name: /Building/ }),
    back: chat.getByRole('button', { name: 'Back', exact: true }),
  };
}

async function converse(page: Page, task: () => object) {
  const at = job.createdAt;
  const turn = {
    ...{ requestId: 'request_1', id: 'turn_1', seq: 1, message: 'Add a red door to the cellar', sentAt: at },
    ...{ reply: 'I can add a red door.', repliedAt: at, attachments: [], admissionError: null, stopJobId: null },
    ...{ proposal: { kind: 'feature', complexity: 2, plan: job.plan }, jobId: job.id },
  };
  const headers = { 'x-ogm-user-id': 'u1' };
  await page.route('**/api/v1/games/game/conversation/messages*', (route) => {
    const messages = route.request().url().includes('job=') ? [] : [turn];
    return route.fulfill({ headers, json: { messages, nextAfter: messages.length } });
  });
  await page.route(`**/api/v1/jobs/${job.id}`, (route) => route.fulfill({ headers, json: task() }));
  const reads: Record<string, object> = {
    detail: { title: job.plan.title, status: 'working', media: [], timeline: [] },
    conversation: { messages: [] },
    stills: { stills: [], pending: 0 },
    timeline: { timeline: [] },
    workflow: { workflow: null },
  };
  await page.route(`**/api/v1/games/game/tickets/${job.aiurIssueNumber}/*`, (route) =>
    route.fulfill({ json: reads[new URL(route.request().url()).pathname.split('/').at(-1)!] }),
  );
  await page.route('**/blobs/sha256/*', (route) => route.fulfill({ path: 'public/proto/art/goblin-play.webp' }));
  const text = (id: string, actor: string, text: string) => ({ id, job_id: job.id, at, actor, kind: 'text', text });
  const lines = [
    text('m_a', 'creator', 'Add a red door to the cellar'),
    { ...fixtures[0], job_id: job.id },
    text('m_b', 'agent', 'Now I am painting it red.'),
  ].map((message, id) => `id: ${id + 1}\nevent: message\ndata: ${JSON.stringify(message)}\n\n`);
  await page.route(`**/api/v1/jobs/${job.id}/chat*`, (route) =>
    route.fulfill({ contentType: 'text/event-stream', body: lines.join('') }),
  );
}
