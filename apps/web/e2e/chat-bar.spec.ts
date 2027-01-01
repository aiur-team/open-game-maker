import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import { installAuthRoutes } from './fixtures/auth-routes';

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
test.setTimeout(90_000);

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

async function installExecutorRoutes(page: Page) {
  await installAuthRoutes(page, { signedIn: true });
  await page.route('**/api/catalog/style-families', (route) => json(route, []));
  await page.route('**/api/catalog/browser', (route) =>
    json(route, { trail: [], categories: [], packs: {}, assets: [], nextCursor: null }),
  );
  const sent: Array<Record<string, unknown>> = [];
  const journal: Array<Record<string, unknown>> = [];
  const append = (role: 'operator' | 'executor', text: unknown, requestId?: number) => {
    const pos = journal.length + 1;
    const message = {
      id: `pos_${pos}`,
      pos,
      role,
      text,
      request_id: requestId,
      attachments: [],
      created_at: new Date().toISOString(),
    };
    journal.push(message);
    return message;
  };
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    if (url.pathname === '/api/v1/me')
      return json(route, { user: { id: 'u1' }, platformRole: 'admin', capability: 'creator' });
    if (url.pathname === '/api/v1/me/executor/thread') return json(route, { conversation_id: 'conv', can_send: true });
    if (url.pathname === '/api/v1/me/executor/thread/uploads' && method === 'POST')
      return json(route, { upload_id: 'up_1' }, 201);
    if (url.pathname === '/api/v1/me/executor/thread/messages' && method === 'POST') {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      sent.push(body);
      const message = append('operator', body.text);
      append('executor', `Reply ${sent.length}`);
      return json(route, { message: { ...message, request_id: message.pos, delivery: 'delivered' } }, 202);
    }
    if (url.pathname === '/api/v1/me/executor/thread/messages') {
      const after = Number(url.searchParams.get('after') ?? 0);
      return json(route, {
        messages: journal.filter((item) => Number(item.pos) > after),
        next_after: journal.length,
        queued: [],
      });
    }
    if (url.pathname === '/api/v1/me/commands') return json(route, { commands: [], sessions: [] });
    if (url.pathname === '/api/v1/telemetry/client-events') return route.fulfill({ status: 204 });
    if (url.pathname === '/api/v1/me/core-commands') return json(route, { commands: [], targets: [] });
    if (url.pathname === '/api/v1/games') return json(route, { games: [] });
    if (url.pathname === '/api/v1/jobs') return json(route, { jobs: [] });
    if (url.pathname.endsWith('/workers'))
      return json(route, { workers: [], daemonUnavailable: false, trackerStale: false, cursor: 0, completed: [] });
    if (url.pathname.endsWith('/review-rounds')) return json(route, { rounds: [] });
    if (url.pathname.endsWith('/previews')) return json(route, { previews: [] });
    if (url.pathname === '/api/v1/notifications/stream')
      return route.fulfill({ contentType: 'text/event-stream', body: 'retry: 60000\n\n' });
    return json(route, { error: 'not_mocked' }, 404);
  });
  return { sent, append };
}

async function expectSendInsideComposer(page: Page) {
  const dialog = page.getByRole('dialog', { name: 'Executor' });
  const composer = dialog.locator('aiur-composer');
  const card = composer.locator('[part="card"]');
  const send = composer.locator('[part="send"]');
  await expect(send).toBeVisible();
  await expect
    .poll(async () => {
      const [sheet, frame, button] = await Promise.all([dialog.boundingBox(), card.boundingBox(), send.boundingBox()]);
      const viewport = page.viewportSize();
      const within = (inner: NonNullable<typeof frame>, outer: NonNullable<typeof frame>) =>
        inner.x >= outer.x - 1 &&
        inner.y >= outer.y - 1 &&
        inner.x + inner.width <= outer.x + outer.width + 1 &&
        inner.y + inner.height <= outer.y + outer.height + 1;
      return Boolean(
        sheet &&
        frame &&
        button &&
        viewport &&
        within(frame, sheet) &&
        within(button, frame) &&
        within(button, { x: 0, y: 0, ...viewport }),
      );
    })
    .toBe(true);
}

test('opens the Executor thread and sends text', async ({ page, hasTouch }, testInfo) => {
  await page.setViewportSize(hasTouch ? { width: 390, height: 844 } : { width: 1280, height: 800 });
  const { sent } = await installExecutorRoutes(page);
  const point = page.getByRole('button', { name: 'Point at something' });

  await page.goto('/all');
  await expect(point).toBeVisible();
  await page.getByRole('button', { name: 'New game', exact: true }).click({ trial: true });
  await testInfo.attach('pinned bar', { body: await page.screenshot(), contentType: 'image/png' });
  const opener = page.locator('.executor-chat-bar').getByRole('button', { name: 'Open the Executor chat' }).first();
  await opener.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Executor' });
  const mic = dialog.getByRole('button', { name: 'Voice', exact: true });
  const send = dialog.getByRole('button', { name: 'Send' });
  await expect(mic).toBeVisible();
  await expect(send).toBeHidden();
  const micBox = await mic.boundingBox();
  await dialog.getByRole('button', { name: 'Add assets', exact: true }).click();
  const assets = page.getByRole('dialog', { name: 'Add assets' });
  const fileChooser = page.waitForEvent('filechooser');
  await assets.getByRole('button', { name: 'Attach files', exact: true }).click();
  await (await fileChooser).setFiles([]);
  await expect(assets).toBeHidden();
  await dialog.getByRole('textbox').fill('Hello Executor');
  await expect(mic).toBeVisible();
  await expectSendInsideComposer(page);
  const draftMicBox = await mic.boundingBox();
  const sendBox = await send.boundingBox();
  expect(sendBox!.x).toBeCloseTo(micBox!.x);
  expect(sendBox!.width).toBe(40);
  expect(draftMicBox!.x + draftMicBox!.width).toBeLessThan(sendBox!.x);
  expect(draftMicBox!.y).toBeCloseTo(sendBox!.y);
  await send.click();
  await expect(mic).toBeVisible();
  await expect(send).toBeHidden();
  await expect(dialog.getByText('Reply 1')).toBeVisible();
  expect(sent).toMatchObject([{ text: 'Hello Executor' }]);
  await expect(point).toHaveCount(0);
  await testInfo.attach('expanded thread', { body: await page.screenshot(), contentType: 'image/png' });
  await dialog.getByRole('button', { name: 'Close' }).press('Escape');
  await expect(point).toBeVisible();
  await expect(opener).toBeFocused();
});

test('attaches a pointed library component and can inspect a catalogue dialog', async ({
  page,
  hasTouch,
}, testInfo) => {
  await page.setViewportSize(hasTouch ? { width: 390, height: 844 } : { width: 1280, height: 800 });
  const { sent } = await installExecutorRoutes(page);
  const point = page.getByRole('button', { name: 'Point at something' });
  const dialog = page.getByRole('dialog', { name: 'Executor' });
  await page.goto('/settings/tools/ui', { waitUntil: 'domcontentloaded' });
  await expect(point).toBeVisible();
  const target = page.getByTestId('specimen-glass-button').getByRole('button', { name: 'Off', exact: true });
  await target.evaluate((node) => node.scrollIntoView({ block: 'center' }));
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  const box = await target.boundingBox();
  if (!box) throw new Error('Catalogue example is outside the viewport');
  await point.click();
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  if (hasTouch) await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y);
  const outline = page.locator('.executor-point-outline');
  await expect(outline).toBeVisible();
  await page.evaluate(() => window.scrollBy(0, 32));
  await expect.poll(async () => (await outline.boundingBox())?.y).toBeCloseTo(box.y - 32);
  await testInfo.attach('pointed library component', { body: await page.screenshot(), contentType: 'image/png' });
  await page.getByRole('button', { name: 'Comment on this' }).click();
  await expect(dialog.getByText('GlassButton', { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(dialog.locator('.executor-thread-pointed img')).toBeVisible();
  await testInfo.attach('crop chip', { body: await page.screenshot(), contentType: 'image/png' });
  await dialog.getByRole('textbox').fill('Change this');
  await expectSendInsideComposer(page);
  await dialog.getByRole('button', { name: 'Send' }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toMatchObject({
    context: { screen: '/settings/tools/ui', element: { component: 'GlassButton' } },
    attachments: [{ upload_id: 'up_1', kind: 'screenshot', mime_type: 'image/webp' }],
  });
  await dialog.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Open dialog', exact: true }).click();
  const example = page.getByRole('dialog', { name: 'Leave game?' });
  const heading = await example.getByRole('heading').boundingBox();
  if (!heading) throw new Error('Catalogue dialog heading is outside the viewport');
  const selectExample = async () => {
    await point.click();
    const x = heading.x + heading.width / 2;
    const y = heading.y + heading.height / 2;
    if (hasTouch) await page.touchscreen.tap(x, y);
    else await page.mouse.click(x, y);
  };
  await selectExample();
  await expect(page.locator('.executor-point-name')).toContainText('GlassDialog');
  await page.keyboard.press('Escape');
  await expect(point).toBeFocused();

  await selectExample();
  await page.getByRole('button', { name: 'Comment on this' }).click();
  await expect(dialog.getByText('GlassDialog', { exact: true })).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole('textbox').click();
  await dialog.getByRole('textbox').fill('Change this dialog');
  await dialog.getByRole('button', { name: 'Send' }).click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1]).toMatchObject({ context: { element: { component: 'GlassDialog' } } });
});

test('keeps the pinned chat off the game route and, per Kevin 12-18, every settings page', async ({ page }) => {
  await installExecutorRoutes(page);
  const point = page.getByRole('button', { name: 'Point at something' });
  await page.goto('/all');
  await expect(point).toBeVisible();
  for (const path of ['/g/g_1', '/settings/account', '/settings/display', '/settings/agents', '/settings/budget'])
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
  await dialog.getByRole('button', { name: 'Close' }).click();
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
