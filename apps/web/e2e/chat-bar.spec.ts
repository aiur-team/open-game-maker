import { expect, test, type Locator } from '@playwright/test';
import { expectSendInsideComposer, installExecutorRoutes, json } from './support/executor-thread-routes';

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
test.setTimeout(90_000);

test('keeps the pinned chat off the game route and, per Kevin 12-18, every settings page', async ({ page }) => {
  await installExecutorRoutes(page);
  const point = page.getByRole('button', { name: 'Point at something' });
  await page.goto('/all');
  await expect(point).toBeVisible();
  for (const path of ['/g/g_1', '/settings', '/settings/account', '/settings/devices', '/settings/energy'])
    await page.goto(path).then(() => expect(point, path).toHaveCount(0));
});

test('reserves space for the pinned chat across app screens', async ({ page, hasTouch }) => {
  await page.setViewportSize(hasTouch ? { width: 390, height: 844 } : { width: 1280, height: 800 });
  await installExecutorRoutes(page);
  for (const path of ['/games', '/all/activity', '/new']) {
    await page.goto(path, { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('button', { name: 'Point at something' })).toBeVisible();
    await expect(page.locator('.app-chrome > main')).toHaveCSS('padding-bottom', '80px');
  }
});

test('dictates a message and speaks the Executor reply to a pointed live voice turn', async ({
  page,
  hasTouch,
}, testInfo) => {
  const activate = (control: Locator) => (hasTouch ? control.tap() : control.click());
  await page.setViewportSize(hasTouch ? { width: 390, height: 844 } : { width: 1280, height: 800 });
  const { sent, append } = await installExecutorRoutes(page);
  await page.addInitScript(() => {
    const mic = new AudioContext();
    navigator.mediaDevices.getUserMedia = async () => {
      const stream = mic.createMediaStreamDestination();
      const oscillator = mic.createOscillator();
      oscillator.connect(stream);
      oscillator.start();
      await mic.resume();
      return stream.stream;
    };
    const utterances: string[] = [];
    Object.defineProperty(window, '__executorSpeech', { value: utterances });
    speechSynthesis.speak = (utterance) => {
      if (utterance.volume > 0) utterances.push(utterance.text);
      queueMicrotask(() => utterance.dispatchEvent(new Event('end')));
    };
  });
  const target = { kind: 'executor', game_id: 'core', creator_id: 'u1' };
  await page.route('**/api/v1/voice/dictation-token', (route) => {
    expect(route.request().postDataJSON()).toMatchObject({ target });
    return json(route, { token: 'dictate', url: 'wss://dictation.example.test/session' });
  });
  const tokens: Array<Record<string, unknown>> = [];
  await page.route('**/api/v1/voice/token', (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    expect(body).toMatchObject({ target });
    tokens.push(body);
    return json(route, { token: 'voice', url: 'wss://voice.example.test/session' });
  });
  let dictationSockets = 0;
  await page.routeWebSocket('wss://dictation.example.test/**', (socket) => {
    const first = dictationSockets++ === 0;
    let partial = false;
    socket.onMessage((message) => {
      const { type } = JSON.parse(String(message)) as { type: string };
      if (type === 'audio' && first && !partial) {
        partial = true;
        socket.send(JSON.stringify({ v: 1, type: 'transcript', kind: 'partial', text: 'This message was dictated' }));
      }
      if (type === 'commit') {
        const text = first ? 'This message was dictated' : '';
        socket.send(JSON.stringify({ v: 1, type: 'transcript', kind: 'final', text }));
        socket.send(JSON.stringify({ v: 1, type: 'ended' }));
      }
    });
  });
  const voiceReply = 'The Executor received the selection.';
  await page.routeWebSocket('wss://voice.example.test/**', (socket) => {
    let spoke = false;
    const send = (fields: Record<string, unknown>) => socket.send(JSON.stringify({ v: 1, ...fields }));
    socket.onMessage((message) => {
      const { type } = JSON.parse(String(message)) as { type: string };
      if (type === 'start') send({ type: 'state', state: 'listening', capabilities: { text: true } });
      if (type !== 'audio' || spoke) return;
      spoke = true;
      send({ type: 'transcript', kind: 'final', text: 'Please update this element', turn_id: 'turn-1' });
      send({ type: 'agent_text', turn_id: 'generic', text: 'Unrelated provider reply', final: true });
      const requestId = 24;
      append('operator', 'Please update this element', requestId);
      append('executor', voiceReply);
      send({ type: 'delivery', draft_id: 'turn-1', status: 'queued', request_id: requestId, pointed: true });
    });
  });

  await page.goto('/all');
  await page.locator('.executor-chat-bar').getByRole('button', { name: 'Open the Executor chat' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Executor' });
  const composer = dialog.locator('aiur-composer');
  const microphone = composer.getByRole('button', { name: 'Voice', exact: true });
  const twoWay = composer.getByRole('button', { name: 'Talk live', exact: true });
  await expect(dialog.getByRole('button', { name: 'Talk live', exact: true })).toHaveCount(0);
  await activate(microphone);
  await expect(composer).toHaveAttribute('data-recording', '');
  await expect(twoWay).toBeVisible();
  await expect(twoWay).toHaveAttribute('aria-pressed', 'false');
  await expect(composer.getByRole('button', { name: 'Mute microphone', exact: true })).toBeVisible();
  await expect(composer.getByRole('button', { name: 'Close voice', exact: true })).toBeVisible();
  await expect(composer.locator('[part="voice-caption"]')).toHaveText('This message was dictated');
  await testInfo.attach('voice recording', { body: await page.screenshot(), contentType: 'image/png' });
  await expectSendInsideComposer(page);
  await activate(composer.getByRole('button', { name: 'Send', exact: true }));
  await expect.poll(() => sent[0]?.text).toBe('This message was dictated');
  await expect(dialog.getByText('Reply 1', { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Minimise', exact: true }).click();
  const box = await page.getByRole('button', { name: 'New game', exact: true }).boundingBox();
  if (!box) throw new Error('New game is outside the viewport');
  await page.getByRole('button', { name: 'Point at something' }).click();
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  if (hasTouch) await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y);
  const caption = page.locator('.executor-point-outline span');
  await expect(caption).toHaveText('GlassOrb · New game');
  const captionBox = await caption.boundingBox();
  const viewport = page.viewportSize();
  if (!captionBox || !viewport) throw new Error('Point caption is outside the viewport');
  expect(captionBox.x).toBeGreaterThanOrEqual(0);
  expect(captionBox.x + captionBox.width).toBeLessThanOrEqual(viewport.width);
  await page.getByRole('button', { name: 'Comment on this' }).click();
  await expect(dialog.getByText('GlassOrb', { exact: true })).toBeVisible({ timeout: 20_000 });
  // The crop is optional: a capture past its time limit sends the point without a screenshot.
  const crop = dialog.locator('.executor-thread-pointed img');
  const hasCrop = (await crop.count()) === 1;
  if (hasCrop) await expect(crop).toHaveAttribute('src', /^blob:/);
  if (hasTouch) await page.setViewportSize({ width: 844, height: 390 });
  const startVoiceControl = (control: Locator) => (hasTouch ? control.tap() : control.press('Enter'));
  await startVoiceControl(microphone);
  await expect.poll(() => dictationSockets).toBe(2);
  await startVoiceControl(twoWay);
  await expect(twoWay).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog.getByRole('button', { name: 'Send' })).toBeHidden();
  await expect
    .poll(() => tokens.filter((token) => token.executor_point))
    .toMatchObject([
      {
        target: { ...target, session_id: expect.any(String) },
        executor_point: {
          context: { screen: '/all', element: { component: 'GlassOrb', label: 'New game' } },
          ...(hasCrop ? { attachment: { upload_id: 'up_1', kind: 'screenshot', mime_type: 'image/webp' } } : {}),
        },
      },
    ]);
  if (!hasCrop) expect(tokens.find((token) => token.executor_point)?.executor_point).not.toHaveProperty('attachment');
  await expect(dialog.getByRole('button', { name: 'Remove', exact: true })).toHaveCount(0);
  const journal = dialog.getByRole('log', { name: '', exact: true });
  const reply = journal.getByText(voiceReply, { exact: true });
  await expect(reply).toBeVisible();
  await expect
    .poll(async () => {
      const [message, log, composer] = await Promise.all([
        reply.boundingBox(),
        journal.boundingBox(),
        dialog.locator('aiur-composer').boundingBox(),
      ]);
      return Boolean(
        message &&
        log &&
        composer &&
        message.y >= log.y - 1 &&
        message.y + message.height <= log.y + log.height + 1 &&
        log.y + log.height <= composer.y + 1,
      );
    })
    .toBe(true);
  await expect(dialog.getByText(voiceReply, { exact: true })).toHaveCount(1);
  await expect
    .poll(() => page.evaluate(() => Reflect.get(window, '__executorSpeech') as string[]))
    .toContain(voiceReply);
  await expect(dialog.getByText('Unrelated provider reply')).toHaveCount(0);
  await activate(composer.getByRole('button', { name: 'Close voice', exact: true }));
  await expect(microphone).toBeVisible();
});
