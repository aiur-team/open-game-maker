import { expect, test, type Page } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installBuildRoutes, job, openBuildChat } from './support/build-chat-fixtures';

/* The page under a chat that fills a phone is not drawn: Safari's engine took twice as long for a picture of the chat.
   Nobody may notice: the page never goes before the chat has arrived nor comes back after it has left. */
test.use({ serviceWorkers: 'block' });

type Frame = { page: number; chat: 'none' | 'arriving' | 'there' };
type Recorded = Window & { frames: Frame[] };

test.beforeEach(async ({ page }, info) => {
  await page.setViewportSize(
    info.project.name === 'phone' ? { width: 390, height: 844 } : { width: 1440, height: 900 },
  );
  await page.route('**/api/v1/**', (route) => route.fulfill({ json: {} }));
  await installAuthRoutes(page, { signedIn: true });
  await installBuildRoutes(page);
  const lists = {
    'workers?activity=1': { workers: [] },
    'tickets/completed': { tickets: [] },
    'review-rounds?*': { rounds: [] },
    'tickets/*/detail*': { title: job.plan.title, status: 'working', media: [], timeline: [] },
  };
  for (const [list, json] of Object.entries(lists))
    await page.route(`**/api/v1/games/*/${list}`, (route) => route.fulfill({ json }));
});

for (const motion of ['no-preference', 'reduce'] as const)
  test(`the page under a task's chat goes and comes back unseen, with motion ${motion}`, async ({ page }, info) => {
    const phone = info.project.name === 'phone';
    await page.emulateMedia({ reducedMotion: motion });
    const { main, card, chat } = await openActivity(page);
    await page.addStyleTag({ content: 'main { padding-bottom: 2000px; }' });
    await page.evaluate(() => scrollTo(0, 40));
    const node = await main.elementHandle();
    await record(page);

    await card.focus();
    await page.keyboard.press('Enter');
    await expect(chat).toBeVisible();
    if (phone) await expect(main).toHaveCSS('opacity', '0');
    /* Some pictures after the chat has arrived, however long that takes: the page stays. */
    await expect.poll(() => picturesWithChat(page)).toBeGreaterThan(10);
    await page.keyboard.press('Escape');
    await expect(chat).toHaveCount(0);

    await expect(card).toBeFocused();
    expect(await page.evaluate(() => scrollY)).toBe(40);
    expect(await main.evaluate((now, before) => now === before, node)).toBe(true);
    const frames = await page.evaluate(() => (window as unknown as Recorded).frames);
    expect(frames.filter((frame) => frame.page !== 1 && (!phone || frame.chat !== 'there'))).toEqual([]);
  });

test('the page is drawn again whenever something shows it beside or through the chat', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'only a phone has a chat that fills the screen');
  const { main, chat } = await openActivity(page, true);
  await expect(main).toHaveCSS('opacity', '0');
  // Notices show above the chat and are read out.
  await expect(page.locator('.notify-stack')).toHaveCSS('opacity', '1');
  await expect(page.locator('.notify-announcements')).toHaveCSS('opacity', '1');

  await page.setViewportSize({ width: 844, height: 390 });
  await expect(main).toHaveCSS('opacity', '1');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(main).toHaveCSS('opacity', '0');

  const now = () => main.evaluate((element) => getComputedStyle(element).opacity);
  // A call's window blurs the page.
  await page.evaluate(() => {
    const call = document.body.appendChild(document.createElement('div'));
    call.className = 'ogm-glass-scrim ogm-voice-scrim';
  });
  expect(await now()).toBe('1');
  await page.evaluate(() => document.querySelector('.ogm-voice-scrim')!.remove());
  await expect(main).toHaveCSS('opacity', '0');
  // The menu over the window shades it.
  await chat.evaluate((element) => element.toggleAttribute('inert', true));
  expect(await now()).toBe('1');
  await chat.evaluate((element) => element.toggleAttribute('inert', false));
  await expect(main).toHaveCSS('opacity', '0');
  // A running game goes on as it does today.
  await page.evaluate(() => document.querySelector('.app-chrome')!.classList.add('is-game-playing'));
  expect(await now()).toBe('1');
});

test('the page under the in-play chat goes, and its Menu button stays', async ({ page }, info) => {
  await page.goto('/all?test');
  await openBuildChat(page);
  const chat = page.locator('.build-chat-dock .build-chat-chat');
  await expect(chat).toBeVisible();
  const main = page.locator('main');
  if (info.project.name === 'phone') await expect(main).toHaveCSS('opacity', '0');
  else await page.waitForTimeout(900);
  await expect(page.locator('.studio-menu-control').first()).toHaveCSS('opacity', '1');
  if (info.project.name !== 'phone') await expect(main).toHaveCSS('opacity', '1');
  await chat.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(main).toHaveCSS('opacity', '1');
});

async function openActivity(page: Page, open = false) {
  await page.goto(`/all/activity?game=${job.gameId}`);
  const card = page.getByRole('button', { name: new RegExp(job.plan.title) }).first();
  await expect(card).toBeVisible();
  if (open) await card.click();
  return { main: page.locator('main'), card, chat: page.getByRole('dialog', { name: job.plan.title }) };
}

const picturesWithChat = (page: Page) =>
  page.evaluate(() => (window as unknown as Recorded).frames.filter(({ chat }) => chat === 'there').length);

/** What each drawn frame shows: how much of the page, and whether the chat has arrived. */
async function record(page: Page) {
  await page.evaluate(() => {
    const frames: Frame[] = ((window as unknown as Recorded).frames = []);
    const look = () => {
      const chat = document.querySelector('.job-conversation-backdrop > .ticket-chat');
      const arriving = chat?.getAnimations().some((animation) => animation.playState === 'running');
      frames.push({
        page: Number(getComputedStyle(document.querySelector('main')!).opacity),
        chat: chat ? (arriving ? 'arriving' : 'there') : 'none',
      });
      requestAnimationFrame(look);
    };
    look();
  });
}
