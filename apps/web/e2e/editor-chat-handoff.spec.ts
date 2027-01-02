import { expect, test, type Page } from '@playwright/test';

import { job as fixture } from './support/build-chat-fixtures';
import { openShell } from './support/editor-shell';

// #5217: a request that becomes its own task stands in the chat as a card, which flies into the menu button.
test.use({ serviceWorkers: 'block' });
test.skip(({ isMobile }) => isMobile, 'each test sets its own viewport');
// This chat is selected at build time. Run with the private conversation enabled, as on the preview.
// eslint-disable-next-line no-restricted-properties
test.skip(process.env.VITE_PRIVATE_GAME_CONVERSATION !== '1', 'requires the private game conversation build');

const headers = { 'x-ogm-user-id': 'u1' };
const task = (id: string, aiurIssueNumber: number, title: string) => ({
  ...{ ...fixture, id, gameId: 'game', aiurIssueNumber, stageText: 'Building' },
  plan: { ...fixture.plan, title },
});
const king = task('j_1', 401, 'Goblin king boss');
const music = task('j_2', 402, 'Menu music');
const jobs: Record<string, typeof king> = { 'Build a goblin king boss.': king, 'And new music for the menu.': music };

for (const size of [
  { width: 390, height: 844 },
  { width: 844, height: 390 },
  { width: 1440, height: 900 },
]) {
  const at = `${size.width}x${size.height}`;

  test(`a new task flies from the chat into the menu at ${at}`, async ({ page }, info) => {
    await page.setViewportSize(size);
    await keepFlights(page);
    const { chat, say, badge, list } = await openChat(page);
    const shot = (name: string) => page.screenshot({ path: info.outputPath(`${name}.png`) });
    await expect(badge).toHaveCount(0);

    await say('Build a goblin king boss.');
    const card = chat.getByRole('button', { name: /Goblin king boss/ });
    await expect(card).toBeInViewport({ ratio: 1 });
    await shot('1-card');
    const flying = page.locator('.ogm-handoff-card.is-flying');
    await flying.waitFor();
    await flying.evaluate((copy) => {
      for (const flight of copy.getAnimations()) Object.assign(flight, { currentTime: 300 }).pause();
    });
    await shot('2-flight');
    const [middle, button] = [
      (await flying.boundingBox())!,
      (await page.locator('.studio-menu-button').boundingBox())!,
    ];
    /* Half the way it is on its way up, and its end is on the menu button. */
    expect(middle.y).toBeGreaterThan(button.y);
    await flying.evaluate((copy) => {
      for (const flight of copy.getAnimations()) flight.currentTime = 580;
    });
    const end = (await flying.boundingBox())!;
    expect(Math.abs(end.x + end.width / 2 - (button.x + button.width / 2))).toBeLessThan(4);
    expect(Math.abs(end.y + end.height / 2 - (button.y + button.height / 2))).toBeLessThan(4);
    await flying.evaluate((copy) => {
      copy.setAttribute('data-looked-at', '');
      copy.remove();
    });
    await page.evaluate(() => Reflect.deleteProperty(HTMLElement.prototype, 'remove'));
    await expect(card).toHaveCount(0);

    await say('And new music for the menu.');
    await expect(list.getByText('Menu music')).toBeVisible();
    await expect(list.getByText('Goblin king boss')).toBeVisible();
    await expect(badge).toHaveText('2');
    await list.evaluate((panel) => Promise.all(panel.getAnimations({ subtree: true }).map(({ finished }) => finished)));
    await shot('3-arrived');
    const box = (await list.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(size.width);
    /* It closes by itself, and nothing of it is left in the chat. */
    await expect(list).toHaveCount(0);
    await expect(chat.getByRole('button', { name: /Goblin king boss|Menu music/ })).toHaveCount(0);
    await shot('4-after');
  });

  test(`with less motion nothing flies and no list opens at ${at}`, async ({ page }, info) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize(size);
    await watch(page);
    const { chat, say, badge } = await openChat(page);
    await say('Build a goblin king boss.');
    const card = chat.getByRole('button', { name: /Goblin king boss/ });
    await expect(card).toBeVisible();
    await expect(badge).toHaveText('1');
    await page.screenshot({ path: info.outputPath('still.png') });
    await expect(card).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { seen: string[] }).seen)).toEqual([]);
  });
}

test('a task that starts while the chat is folded opens from the list under the menu', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let state = 'queued';
  const { chat, say, badge, list } = await openChat(page, [], () => state);
  await say('Build a goblin king boss.');
  await expect(chat.getByText('Build a goblin king boss.')).toBeVisible();
  await chat.getByRole('button', { name: 'Minimise' }).click();
  await expect(badge).toHaveCount(0);
  state = king.state;
  await list.getByRole('button', { name: /Goblin king boss/ }).click();
  await expect(chat.getByRole('heading', { name: king.plan.title })).toBeVisible();
});

test('a task that was running before the editor opened stays where it is', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await watch(page);
  const { chat, badge } = await openChat(page, ['Build a goblin king boss.']);
  await expect(chat.getByText('On it.')).toBeVisible();
  await expect(chat.getByRole('button', { name: /Building/ })).toBeVisible();
  await expect(chat.getByRole('button', { name: /Goblin king boss/ })).toHaveCount(0);
  await expect(badge).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { seen: string[] }).seen)).toEqual([]);
});

/** The card in flight stays until the test lets it go, so that it can be looked at. */
const keepFlights = (page: Page) =>
  page.addInitScript(() => {
    const remove = Element.prototype.remove;
    HTMLElement.prototype.remove = function (this: HTMLElement) {
      if (!this.classList.contains('is-flying') || this.hasAttribute('data-looked-at')) remove.call(this);
    };
  });

/** Lists what flew or opened. */
const watch = (page: Page) =>
  page.addInitScript(() => {
    const seen: string[] = [];
    Object.assign(window, { seen });
    new MutationObserver((changes) => {
      for (const { addedNodes } of changes)
        for (const node of addedNodes)
          if (node instanceof Element && node.matches('.is-flying, .ogm-handoff-card-menu')) seen.push(node.className);
    }).observe(document, { childList: true, subtree: true });
  });

async function openChat(page: Page, before: string[] = [], state = () => king.state as string) {
  const turns = before.map((message, index) => turn(message, `request_${index + 1}`, index + 1));
  await openShell(page, 'Goblin Cellar', {
    routes: async () => {
      await page.route('**/api/v1/games/game/conversation/messages*', (route, request) => {
        if (request.method() === 'POST') {
          const { requestId, message } = request.postDataJSON() as { requestId: string; message: string };
          const sent = turn(message, requestId, turns.length + 1);
          turns.push(sent);
          return route.fulfill({ headers, json: sent });
        }
        const messages = request.url().includes('job=') ? [] : turns;
        return route.fulfill({ headers, json: { messages, nextAfter: messages.length } });
      });
      for (const job of [king, music])
        await page.route(`**/api/v1/jobs/${job.id}`, (route) =>
          route.fulfill({ headers, json: { ...job, state: state() } }),
        );
      await page.route('**/api/v1/me/tasks', (route) => route.fulfill({ json: { tasks: [] } }));
    },
  });
  const box = page.locator('aiur-composer textarea').filter({ visible: true });
  await box.click();
  return {
    chat: page.locator('#edit-chat'),
    badge: page.locator('.studio-menu-badge'),
    list: page.locator('.ogm-handoff-card-menu'),
    say: async (words: string) => {
      await box.fill(words);
      await box.press('Enter');
    },
  };
}

function turn(message: string, requestId: string, seq: number) {
  const job = jobs[message]!;
  const at = new Date().toISOString();
  return {
    ...{ requestId, id: `turn_${seq}`, seq, message, sentAt: at, reply: 'On it.', repliedAt: at },
    ...{ attachments: [], admissionError: null, stopJobId: null, jobId: job.id },
    proposal: { kind: 'feature', complexity: 2, plan: job.plan },
  };
}
