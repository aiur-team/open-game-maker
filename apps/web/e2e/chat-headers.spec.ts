import sharp from 'sharp';

import { expect, test, type Locator, type Page } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installBuildRoutes, job, message, openBuildChat } from './support/build-chat-fixtures';
import { installGameApi } from './support/mock-game-api';

// #3662: messages showed through the title, buttons and tabs of a task's chat and of the in-play chat, and both titles
// began with "Main version". One device pixel per CSS pixel keeps the comparison quick with software rendering.
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce', deviceScaleFactor: 1 });

const lines = Array.from({ length: 24 }, (_, index) => `Message ${index}: moonlight now falls through the door.`);

test.beforeEach(async ({ page }, info) => {
  await page.setViewportSize(
    info.project.name === 'phone' ? { width: 390, height: 844 } : { width: 1440, height: 900 },
  );
  await page.route('**/api/v1/**', (route) => route.fulfill({ json: {} }));
  await installAuthRoutes(page, { signedIn: true });
});

test("a task's chat from Activity names the task and keeps messages out of its header", async ({ page }, info) => {
  await installTaskChat(page);
  await page.route('**/api/v1/games/*/workers?activity=1', (route) => route.fulfill({ json: { workers: [] } }));
  await page.route('**/api/v1/games/*/tickets/completed', (route) => route.fulfill({ json: { tickets: [] } }));
  await page.route('**/api/v1/games/*/review-rounds?*', (route) => route.fulfill({ json: { rounds: [] } }));
  await page.goto(`/all/activity?game=${job.gameId}`);
  const card = page.getByRole('button', { name: new RegExp(job.plan.title) });
  await card.first().click();
  const chat = page.getByRole('dialog', { name: job.plan.title });
  // A phone pins the title and tabs over the messages. The wide window has room for the number, and no tabs.
  if (info.project.name === 'phone')
    await expectClearHeader(chat, '.ticket-chat-header', '.ticket-chat-tabs', job.plan.title);
  else await expectClearHeader(chat, '.tkm-h', '.tkm-h', `#${job.aiurIssueNumber} ${job.plan.title}`);
});

// #3972: the window stayed over the next page until somebody pressed its X.
test("a task's chat from Activity goes away together with that page", async ({ page }) => {
  await installTaskChat(page, 2);
  await page.route('**/api/v1/games/*/workers?activity=1', (route) => route.fulfill({ json: { workers: [] } }));
  await page.route('**/api/v1/games/*/tickets/completed', (route) => route.fulfill({ json: { tickets: [] } }));
  await page.route('**/api/v1/games/*/review-rounds?*', (route) => route.fulfill({ json: { rounds: [] } }));
  await page.goto(`/all/activity?game=${job.gameId}`);
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page).toHaveURL(/\/all$/u);
  await page.goBack();
  const card = page.getByRole('button', { name: new RegExp(job.plan.title) });
  await card.first().click();
  const chat = page.getByRole('dialog', { name: job.plan.title });
  await expect(chat).toBeVisible();
  await page.goForward();
  await expect(page).toHaveURL(/\/all$/u);
  await expect(chat).toBeHidden();
});

test('the in-play chat names the task and keeps messages out of its header', async ({ page }) => {
  await installTaskChat(page);
  await page.goto('/all?test');
  await openBuildChat(page);
  const chat = page.locator('.build-chat-dock .build-chat-chat');
  await expectClearHeader(chat, '.build-chat-chat-head', '.build-chat-tabs', job.plan.title);
});

// Kevin, 2026-12-22: "pin message chats to the bottom in all contexts", and the switch "to take up full width".
for (const place of ['Activity', 'the in-play menu'])
  test(`a short chat from ${place} has its message box at the bottom and a full-width switch`, async ({
    page,
  }, info) => {
    await installTaskChat(page, 2);
    await page.route('**/api/v1/games/*/workers?activity=1', (route) => route.fulfill({ json: { workers: [] } }));
    await page.route('**/api/v1/games/*/tickets/completed', (route) => route.fulfill({ json: { tickets: [] } }));
    await page.route('**/api/v1/games/*/review-rounds?*', (route) => route.fulfill({ json: { rounds: [] } }));
    const inPlay = place !== 'Activity';
    // The wide window shows the details beside the messages, so it has no switch.
    const wide = !inPlay && info.project.name !== 'phone';
    await page.goto(inPlay ? '/all?test' : `/all/activity?game=${job.gameId}`);
    if (inPlay) await openBuildChat(page);
    else
      await page
        .getByRole('button', { name: new RegExp(job.plan.title) })
        .first()
        .click();
    const chat = inPlay ? page.locator('.build-chat-panel') : page.getByRole('dialog', { name: job.plan.title });
    await expect(chat.getByText(lines[1]!)).toBeVisible();
    await expect(chat.getByRole('button', { name: 'Model and effort settings' })).toHaveCount(0);
    const height = page.viewportSize()!.height;
    const box = async (part: Locator) => (await part.boundingBox())!;
    await expect.poll(async () => (await box(chat)).height).toBeGreaterThan(height * 0.85);
    const [frame, field, last] = [
      await box(chat),
      await box(chat.locator('aiur-composer')),
      await box(chat.getByText(lines[1]!)),
    ];
    expect(frame.y + frame.height - (field.y + field.height)).toBeLessThan(30);
    expect(field.y - (last.y + last.height)).toBeLessThan(70);
    const tabs = chat.getByRole('group', { name: 'Conversation' });
    if (wide) await expect(tabs).toHaveCount(0);
    else expect((await box(tabs)).width).toBeGreaterThan(frame.width - 40);
  });

test('Ask for a change while playing keeps messages out of its header', async ({ page }) => {
  // This chat is selected at build time. Run with the private conversation enabled, as on the preview.
  // eslint-disable-next-line no-restricted-properties
  test.skip(process.env.VITE_PRIVATE_GAME_CONVERSATION !== '1', 'requires the private game conversation build');
  await installGameApi(page, undefined, 'Moon Gate');
  await page.route('**/api/v1/games/game/conversation/messages*', (route) =>
    route.fulfill({ headers: { 'x-ogm-user-id': 'u1' }, json: { messages: turns(), nextAfter: lines.length / 2 } }),
  );
  // The menu offers this chat until the game's own pause panel takes over, so the game stays loading here.
  await page.route('**/api/v1/artifacts/**', () => {});
  await page.goto('/g/game?mode=play&test');
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('button', { name: 'Ask for a change' }).first().click();
  const chat = page.locator('.build-chat-dock .build-chat-chat');
  await expectClearHeader(chat, '.build-chat-chat-head', '.build-chat-chat-head', 'Moon Gate');
});

test('a live call keeps its transcript clear of the messages in the in-play chat', async ({ page }) => {
  await installTaskChat(page);
  await installVoiceCall(page);
  await page.goto('/all?test');
  await openBuildChat(page);
  const chat = page.locator('.build-chat-dock .build-chat-chat');
  await chat.getByRole('button', { name: 'Voice', exact: true }).click();
  await chat.getByRole('button', { name: 'Talk live', exact: true }).click();
  const call = page.getByRole('dialog', { name: 'Live voice' });
  await expect(call.getByText('The door is lit.')).toBeVisible();
  await call.getByRole('button', { name: 'Back to chat' }).click();
  const transcript = chat.getByRole('log', { name: 'Live voice conversation' });
  await expect(transcript.getByText('The door is lit.')).toBeVisible();
  // It is a second message list by the composer, so the header's rules must not reach it.
  await expect(transcript).toHaveCSS('mask-image', 'none');
  await expect
    .poll(async () => {
      const [spoken, messages] = [await transcript.boundingBox(), await chat.getByRole('log').first().boundingBox()];
      return spoken!.y - (messages!.y + messages!.height);
    })
    .toBeGreaterThanOrEqual(0);
});

/* Every deploy, and a phone that loses its signal, leave the app without answers for a while. */
test("a task's chat keeps its text and its live call while the API is away (#3825)", async ({ page }) => {
  await page.clock.install();
  await installTaskChat(page);
  await installVoiceCall(page);
  const lists = {
    'workers?activity=1': { workers: [] },
    'tickets/completed': { tickets: [] },
    'review-rounds?*': { rounds: [] },
  };
  for (const [list, json] of Object.entries(lists))
    await page.route(`**/api/v1/games/*/${list}`, (route) => route.fulfill({ json }));
  await page.goto(`/all/activity?game=${job.gameId}`);
  const card = page.getByRole('button', { name: new RegExp(job.plan.title) });
  await card.first().click();
  const chat = page.getByRole('dialog', { name: job.plan.title });
  await chat.getByRole('button', { name: 'Voice', exact: true }).click();
  await chat.getByRole('button', { name: 'Talk live', exact: true }).click();
  const call = page.getByRole('dialog', { name: 'Live voice' });
  await expect(call.getByText('The door is lit.')).toBeVisible();
  await call.getByRole('button', { name: 'Back to chat' }).click();
  const field = chat.locator('aiur-composer textarea');
  await field.fill('Make the gate taller');

  let checks = 0;
  await page.route('**/api/v1/**', (route) => {
    if (route.request().url().endsWith('/me')) checks += 1;
    return route.abort('connectionfailed');
  });
  /* A check, its second try, and the check after them: by then the app has given up on the first. */
  for (const check of [1, 2, 3]) {
    await page.clock.fastForward(30_000);
    await expect.poll(() => checks).toBeGreaterThanOrEqual(check);
  }
  await expect(field).toHaveValue('Make the gate taller');
  await expect(chat.locator('aiur-composer[data-live-call]')).toBeVisible();

  await page.route('**/api/v1/me', (route) => route.fulfill({ status: 403, json: { error: 'forbidden' } }));
  await page.clock.fastForward(30_000);
  await expect(chat).toBeHidden();
});

/** With a message right behind the title, hiding every message must change nothing from the header down to `last`. */
async function expectClearHeader(chat: Locator, header: string, last: string, name: string) {
  const log = chat.getByRole('log');
  const title = chat.locator(header).getByRole('heading');
  await expect.soft(title).toHaveText(new RegExp(`^${name}`));
  await expect(chat.getByText(lines[23]!)).toBeVisible();
  const box = async (part: Locator) => (await part.boundingBox())!;
  await expect
    .poll(async () => {
      const [behind, front] = [await box(chat.getByText(lines[4]!)), await box(title)];
      const distance = behind.y + behind.height / 2 - (front.y + front.height / 2);
      await log.evaluate((el, by) => (el.scrollTop += by), distance);
      return Math.abs(distance);
    })
    .toBeLessThan(2);

  const [top, bottom] = [await box(chat.locator(header)), await box(chat.locator(last))];
  const clip = { ...top, height: bottom.y + bottom.height - top.y };
  const headerPixels = async (messages: 'visible' | 'hidden') => {
    await log.evaluate((el, visibility) => (el.style.visibility = visibility), messages);
    const shot = await chat.page().screenshot({ animations: 'disabled', clip });
    return sharp(shot).raw().toBuffer();
  };
  await expect
    .poll(
      async () => {
        const [shown, hidden] = [await headerPixels('visible'), await headerPixels('hidden')];
        return shown.reduce((most, value, index) => Math.max(most, Math.abs(value - hidden[index]!)), 0);
      },
      { message: 'largest colour difference the messages make in the header, of 255', timeout: 30_000 },
    )
    .toBeLessThan(8);
}

async function installTaskChat(page: Page, count = lines.length) {
  await installBuildRoutes(page);
  await page.route('**/api/v1/games/*/tickets/*/detail*', (route) =>
    route.fulfill({ json: { title: job.plan.title, status: 'working', media: [], timeline: [] } }),
  );
  const events = lines.slice(0, count).map((text, index) => {
    const id = `m_${String(index).padStart(2, '0')}`;
    const value = message(id, 'text', { actor: index % 2 ? 'agent' : 'creator', text });
    return `id: ${index + 1}\nevent: message\ndata: ${JSON.stringify(value)}\n\n`;
  });
  await page.route('**/api/v1/jobs/*/chat*', (route) =>
    route.fulfill({ contentType: 'text/event-stream', body: events.join('') }),
  );
}

/** The same lines as a private conversation: each turn holds the creator's message and the agent's reply. */
function turns() {
  return Array.from({ length: lines.length / 2 }, (_, index) => ({
    requestId: `request_${index}`,
    id: `turn_${index}`,
    seq: index + 1,
    message: lines[2 * index],
    sentAt: job.createdAt,
    reply: lines[2 * index + 1],
    repliedAt: job.createdAt,
    attachments: [],
    proposal: null,
    jobId: null,
    admissionError: null,
    stopJobId: null,
  }));
}

/** A voice service that hears one sentence and answers it. */
async function installVoiceCall(page: Page) {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => new AudioContext().createMediaStreamDestination().stream;
  });
  for (const kind of ['dictation-token', 'token'])
    await page.route(`**/api/v1/voice/${kind}`, (route) =>
      route.fulfill({ json: { token: kind, url: `wss://voice.example.test/${kind}` } }),
    );
  await page.routeWebSocket('wss://voice.example.test/**', (socket) => {
    const send = (frame: object) => socket.send(JSON.stringify({ v: 1, ...frame }));
    const live = new URL(socket.url()).pathname === '/token';
    socket.onMessage((data) => {
      const { type } = JSON.parse(String(data)) as { type: string };
      if (type === 'commit') {
        send({ type: 'transcript', kind: 'final', text: '' });
        send({ type: 'ended' });
      }
      if (type !== 'start' || !live) return;
      send({ type: 'state', state: 'listening', capabilities: { text: true } });
      send({ type: 'transcript', kind: 'final', text: 'Light the door.' });
      send({ type: 'agent_text', turn_id: 'turn-1', text: 'The door is lit.', final: true });
    });
  });
}
