import { expect, test, type Locator, type Page } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installBuildRoutes, job, message, openBuildChat } from './support/build-chat-fixtures';
import { installEditVoiceFixture } from './support/edit-voice-fixture';

// #3711: after Back to chat, the spoken lines of a long call pushed mute and end call out of view.
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
test.skip(({ isMobile }) => isMobile, 'Sets its own viewport.');

const exchanges = 20;
const spoken = (index: number) => `Exchange ${index}: make the moonlit door a little taller, please.`;
const answer = (index: number) => `Answer ${index}: the door now reaches the lintel and keeps its moonlight.`;

for (const [width, height] of [
  [390, 844],
  [844, 390],
  [1440, 900],
] as const)
  for (const place of ['the in-play chat', "a task's chat from Activity", 'the Edit chat'] as const)
    test(`mute and end call stay usable after a long call in ${place} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const chat = await startLongCall(page, place);
      const lines = chat.getByRole('log', { name: 'Live voice conversation' });
      await expect(lines.getByText(answer(exchanges - 1))).toBeVisible();
      await page.screenshot({ path: info.outputPath('after-back-to-chat.png') });

      const composer = chat.locator('aiur-composer');
      await expect.poll(() => unreachable(composer), { message: 'cut off or covered' }).toEqual([]);
      // The lines scroll instead: the newest is in sight, and the first can still be read.
      const hidden = await lines.evaluate((list) => list.scrollHeight - list.clientHeight);
      expect(hidden, 'the lines scroll').toBeGreaterThan(0);
      await lines.getByText(spoken(0)).scrollIntoViewIfNeeded();
      await expect(lines.getByText(spoken(0))).toBeInViewport();

      await composer.locator('[part="mic"]').click();
      await expect(composer).toHaveAttribute('data-mic-muted', '');
      await composer.locator('[part="voice"]').click();
      await expect(composer).not.toHaveAttribute('data-live-call');
    });

/* The parts of mute and end call that a tap would miss: outside the page, clipped or covered. */
async function unreachable(composer: Locator) {
  return composer.evaluate((element) => {
    const root = element.shadowRoot!;
    return (['mic', 'voice'] as const).flatMap((part) => {
      const button = root.querySelector(`[part="${part}"]`)!;
      const { left, top, width, height } = button.getBoundingClientRect();
      if (!width || !height) return [`${part}: not drawn`];
      return (
        [
          [0.5, 0.1],
          [0.5, 0.9],
          [0.1, 0.5],
          [0.9, 0.5],
        ] as const
      ).flatMap(([x, y]) => {
        const at = [left + x * width, top + y * height] as const;
        const hit = document.elementFromPoint(...at) === element && root.elementFromPoint(...at)?.closest('button');
        return hit === button ? [] : [`${part} at ${x},${y}`];
      });
    });
  });
}

async function startLongCall(page: Page, place: 'the in-play chat' | "a task's chat from Activity" | 'the Edit chat') {
  let chat: Locator;
  if (place === 'the Edit chat') {
    const session = await installEditVoiceFixture(page);
    await session.start();
    for (let index = 0; index < exchanges; index += 1) {
      session.send({ type: 'transcript', kind: 'final', text: spoken(index) });
      session.send({ type: 'agent_text', turn_id: `turn-${index}`, text: answer(index), final: true });
    }
    chat = page.locator('.edit-workspace-chat');
  } else {
    await installTaskChat(page);
    await installLongVoiceCall(page);
    if (place === 'the in-play chat') {
      await page.goto('/all?test');
      await openBuildChat(page);
      chat = page.locator('.build-chat-dock .build-chat-panel');
    } else {
      await page.goto(`/all/activity?game=${job.gameId}`);
      await page
        .getByRole('button', { name: new RegExp(job.plan.title) })
        .first()
        .click();
      chat = page.getByRole('dialog', { name: job.plan.title });
    }
    await chat.getByRole('button', { name: 'Voice', exact: true }).click();
    await chat.getByRole('button', { name: 'Talk live', exact: true }).click();
  }
  const call = page.getByRole('dialog', { name: 'Live voice' });
  await expect(call.getByText(answer(exchanges - 1))).toBeVisible();
  await call.getByRole('button', { name: 'Back to chat' }).click();
  await expect(call).toBeHidden();
  return chat;
}

async function installTaskChat(page: Page) {
  await page.route('**/api/v1/**', (route) => route.fulfill({ json: {} }));
  await installAuthRoutes(page, { signedIn: true });
  await installBuildRoutes(page);
  await page.route('**/api/v1/games/*/tickets/*/detail*', (route) =>
    route.fulfill({ json: { title: job.plan.title, status: 'working', media: [], timeline: [] } }),
  );
  await page.route('**/api/v1/games/*/workers?activity=1', (route) => route.fulfill({ json: { workers: [] } }));
  await page.route('**/api/v1/games/*/tickets/completed', (route) => route.fulfill({ json: { tickets: [] } }));
  await page.route('**/api/v1/games/*/review-rounds?*', (route) => route.fulfill({ json: { rounds: [] } }));
  const typed = message('m_1', 'text', { actor: 'creator', text: 'Light the door.' });
  await page.route('**/api/v1/jobs/*/chat*', (route) =>
    route.fulfill({
      contentType: 'text/event-stream',
      body: `id: 1\nevent: message\ndata: ${JSON.stringify(typed)}\n\n`,
    }),
  );
}

/** A voice service that hears a long call. */
async function installLongVoiceCall(page: Page) {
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
      for (let index = 0; index < 20; index += 1) {
        send({
          type: 'transcript',
          kind: 'final',
          text: `Exchange ${index}: make the moonlit door a little taller, please.`,
        });
        const text = `Answer ${index}: the door now reaches the lintel and keeps its moonlight.`;
        send({ type: 'agent_text', turn_id: `turn-${index}`, text, final: true });
      }
    });
  });
}
