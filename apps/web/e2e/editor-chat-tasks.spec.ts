import { expect, test, type Page } from '@playwright/test';

import { job as fixture } from './support/build-chat-fixtures';
import { openShell } from './support/editor-shell';

// #5217: the editor's chat has the Chat / Tasks switch. Tasks lists what is in flight in this game, in two groups.
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
test.skip(({ isMobile }) => isMobile, 'each test sets its own viewport');
// This chat is selected at build time. Run with the private conversation enabled, as on the preview.
// eslint-disable-next-line no-restricted-properties
test.skip(process.env.VITE_PRIVATE_GAME_CONVERSATION !== '1', 'requires the private game conversation build');

const headers = { 'x-ogm-user-id': 'u1' };
const king = {
  ...fixture,
  ...{ id: 'j_1', gameId: 'game', aiurIssueNumber: 401, plan: { ...fixture.plan, title: 'Goblin king boss' } },
};

for (const size of [
  { width: 390, height: 844 },
  { width: 844, height: 390 },
  { width: 1440, height: 900 },
]) {
  test(`the chat and its tasks at ${size.width}x${size.height}`, async ({ page }, info) => {
    await page.setViewportSize(size);
    const chat = await openChat(page);
    const box = page.locator('aiur-composer textarea').filter({ visible: true });
    await box.fill('And new music');
    const tab = (name: string) =>
      chat.getByRole('group', { name: 'Conversation' }).getByRole('button', { name, exact: true });
    await expect(tab('Chat')).toHaveAttribute('aria-pressed', 'true');
    await page.screenshot({ path: info.outputPath('chat.png') });
    /* Sideways the switch stands in the head, beside the game's name and not on it. */
    const name = await chat
      .locator('.chat-head .tt > *')
      .evaluateAll((lines) =>
        lines.map((line) => line.getBoundingClientRect()).map(({ right, bottom }) => ({ right, bottom })),
      );
    const bar = (await chat.getByRole('group', { name: 'Conversation' }).boundingBox())!;
    for (const line of name) expect(line.right <= bar.x || line.bottom <= bar.y).toBe(true);

    await tab('Tasks').click();
    const mine = chat.getByRole('region', { name: 'From this chat' });
    const rest = chat.getByRole('region', { name: 'Rest of this game' });
    await expect(mine.getByRole('button', { name: /Goblin king boss/ })).toBeVisible();
    await expect(mine.getByRole('button')).toHaveCount(1);
    await expect(rest.getByRole('button', { name: /Menu music/ })).toHaveCount(1);
    await expect(rest.getByRole('button', { name: /Goblin king boss/ })).toHaveCount(0);
    /* A task of another game is in neither group. */
    await expect(chat.getByText('Helm sky')).toHaveCount(0);
    await expect(box).toHaveCount(0);
    await page.screenshot({ path: info.outputPath('tasks.png') });

    /* A task this chat started opens in the panel, as from its line. Back leads to the list. */
    await mine.getByRole('button', { name: /Goblin king boss/ }).press('Enter');
    await expect(chat.getByRole('heading', { name: king.plan.title })).toBeVisible();
    await chat.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(mine).toBeVisible();

    await tab('Chat').click();
    await expect(box).toHaveValue('And new music');
    /* Folded from Tasks, the message bar stands there again, and Escape puts the keys in it. */
    await tab('Tasks').click();
    await chat.getByRole('button', { name: 'Minimise' }).click();
    await expect(box).toHaveValue('And new music');
    await box.click();
    await tab('Tasks').click();
    await tab('Tasks').press('Escape');
    await expect(box).toBeFocused();
  });
}

async function openChat(page: Page) {
  const at = king.createdAt;
  const turn = {
    ...{ requestId: 'request_1', id: 'turn_1', seq: 1, message: 'Build a goblin king boss.', sentAt: at },
    ...{ reply: 'On it.', repliedAt: at, attachments: [], admissionError: null, stopJobId: null },
    ...{ proposal: { kind: 'feature', complexity: 2, plan: king.plan }, jobId: king.id },
  };
  const work = (gameId: string, number: string, title: string) => ({
    ...{ gameId, gameTitle: gameId, kind: 'ticket', number, ticket: number, title, state: 'queued', percent: 10 },
  });
  await openShell(page, 'Goblin Cellar', {
    routes: async () => {
      await page.route('**/api/v1/games/game/conversation/messages*', (route, request) => {
        const messages = request.url().includes('job=') ? [] : [turn];
        return route.fulfill({ headers, json: { messages, nextAfter: messages.length } });
      });
      await page.route(`**/api/v1/jobs/${king.id}`, (route) => route.fulfill({ headers, json: king }));
      await page.route(`**/api/v1/jobs/${king.id}/chat*`, (route) =>
        route.fulfill({ contentType: 'text/event-stream', body: '' }),
      );
      await page.route('**/api/v1/games/game/workers*', (route) =>
        route.fulfill({
          json: {
            workers: [
              { ticket: '401', title: king.plan.title, percent: 40, etaSeconds: null, last: 'Building the throne' },
            ],
          },
        }),
      );
      await page.route('**/api/v1/me/open-work', (route) =>
        route.fulfill({
          json: { stale: false, work: [work('game', '402', 'Menu music'), work('helm', '401', 'Helm sky')] },
        }),
      );
      await page.route('**/api/v1/games/game/tickets/completed', (route) =>
        route.fulfill({ json: { tickets: [], stale: false } }),
      );
      await page.route('**/api/v1/me/tasks', (route) => route.fulfill({ json: { tasks: [] } }));
      const reads: Record<string, object> = {
        detail: { title: king.plan.title, status: 'working', media: [], timeline: [] },
        conversation: { messages: [] },
        stills: { stills: [], pending: 0 },
        timeline: { timeline: [] },
        workflow: { workflow: null },
      };
      await page.route(`**/api/v1/games/game/tickets/${king.aiurIssueNumber}/*`, (route) =>
        route.fulfill({ json: reads[new URL(route.request().url()).pathname.split('/').at(-1)!] }),
      );
    },
  });
  await page.locator('aiur-composer textarea').filter({ visible: true }).click();
  return page.locator('#edit-chat');
}
