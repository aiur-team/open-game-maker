import { expect, test } from '@playwright/test';
import {
  attachStill,
  expectPointUpload,
  expectSendInsideComposer,
  installExecutorRoutes,
  json,
  readPointCrop,
} from './support/executor-thread-routes';

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
test.setTimeout(90_000);

test('opens the Executor thread and sends text', async ({ page, hasTouch }, testInfo) => {
  await page.setViewportSize(hasTouch ? { width: 390, height: 844 } : { width: 1280, height: 800 });
  const { sent } = await installExecutorRoutes(page);
  const point = page.getByRole('button', { name: 'Point at something' });

  await page.goto('/all');
  await expect(point).toBeVisible();
  await page.getByRole('button', { name: 'New game', exact: true }).click({ trial: true });
  await attachStill(page, testInfo, 'pinned bar');
  const opener = page.locator('.executor-chat-bar').getByRole('button', { name: 'Open the Executor chat' }).first();
  await opener.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Executor' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('textbox', { name: 'Ask for a change', exact: true })).toBeVisible();
  await expect(dialog.getByLabel('All conversations', { exact: true })).toBeVisible();
  await expect(page.locator('.executor-thread-backdrop')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(page.locator('.executor-thread-backdrop')).toHaveCSS('backdrop-filter', 'none');
  await expect
    .poll(async () => {
      const sheet = await dialog.boundingBox();
      const viewport = page.viewportSize()!;
      if (!sheet) return false;
      const expectedHeight = viewport.height * 0.7038;
      const expectedWidth = Math.min(560, viewport.width);
      return (
        Math.abs(sheet.y + sheet.height - viewport.height) <= 1 &&
        Math.abs(sheet.height - expectedHeight) <= 1 &&
        Math.abs(sheet.width - expectedWidth) <= 1 &&
        Math.abs(sheet.x - (viewport.width - sheet.width) / 2) <= 1
      );
    })
    .toBe(true);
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
  const textbox = dialog.getByRole('textbox');
  const emptyInput = (await textbox.boundingBox())!;
  await textbox.fill('Make the torches flicker like real flames with a gentler transition between the colours.');
  await expect.poll(async () => (await textbox.boundingBox())?.height).toBeCloseTo(emptyInput.height);
  await expectSendInsideComposer(page);
  await textbox.fill('First line\nSecond line');
  await expect.poll(async () => (await textbox.boundingBox())!.height).toBeGreaterThan(emptyInput.height);
  await textbox.fill('Hello Executor');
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
  await attachStill(page, testInfo, 'expanded thread');
  await dialog.getByRole('button', { name: 'Minimise', exact: true }).press('Escape');
  await expect(point).toBeVisible();
  await expect(opener).toBeFocused();
  await opener.press('Enter');
  await dialog.getByLabel('All conversations', { exact: true }).click();
  await expect(page).toHaveURL(/\/all\/activity(?:\?|$)/u);
  await expect(dialog).toHaveCount(0);
});

test('attaches a pointed library component and can inspect a catalogue dialog', async ({
  page,
  hasTouch,
}, testInfo) => {
  await page.setViewportSize(hasTouch ? { width: 390, height: 844 } : { width: 1280, height: 800 });
  const { sent, uploads } = await installExecutorRoutes(page);
  const point = page.getByRole('button', { name: 'Point at something' });
  const dialog = page.getByRole('dialog', { name: 'Executor' });
  await page.goto('/admin/ui', { waitUntil: 'domcontentloaded' });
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
  await attachStill(page, testInfo, 'pointed library component');
  await page.getByRole('button', { name: 'Comment on this' }).click();
  await expect(dialog.getByText('GlassButton', { exact: true })).toBeVisible({ timeout: 20_000 });
  const crop = await readPointCrop(dialog.locator('.executor-thread-pointed img'));
  await attachStill(page, testInfo, 'crop chip');
  await dialog.getByRole('textbox').fill('Change this');
  await expectSendInsideComposer(page);
  await dialog.getByRole('button', { name: 'Send' }).click();
  await expect.poll(() => sent.length).toBe(1);
  expectPointUpload(uploads, crop);
  const viewport = await page.evaluate(
    () => `${innerWidth}x${innerHeight}@${Math.round(devicePixelRatio * 100) / 100}x`,
  );
  expect(sent[0]).toMatchObject({
    context: {
      screen: '/admin/ui',
      element: { component: 'GlassButton', label: 'Off', viewport, build: expect.stringMatching(/^[\w.-]+$/u) },
    },
    attachments: [{ upload_id: 'up_1', kind: 'screenshot', mime_type: 'image/webp' }],
  });
  await dialog.getByRole('button', { name: 'Minimise', exact: true }).click();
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

test('keeps pointed dictation controls reachable after rotating to landscape', async ({ page, hasTouch }) => {
  test.skip(!hasTouch, 'Phone rotation');
  await page.setViewportSize({ width: 390, height: 844 });
  const { sent, uploads } = await installExecutorRoutes(page);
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
  });
  await page.route('**/api/v1/voice/dictation-token', (route) =>
    json(route, { token: 'dictate', url: 'wss://dictation.example.test/session' }),
  );
  await page.route('**/api/v1/voice/token', (route) =>
    json(route, { token: 'voice', url: 'wss://voice.example.test/session' }),
  );
  const text = 'Make the selected control easier to read.';
  await page.routeWebSocket('wss://dictation.example.test/**', (socket) => {
    let partial = false;
    socket.onMessage((message) => {
      const { type } = JSON.parse(String(message)) as { type: string };
      if (type === 'audio' && !partial) {
        partial = true;
        socket.send(JSON.stringify({ v: 1, type: 'transcript', kind: 'partial', text }));
      }
      if (type === 'commit') {
        socket.send(JSON.stringify({ v: 1, type: 'transcript', kind: 'final', text }));
        socket.send(JSON.stringify({ v: 1, type: 'ended' }));
      }
    });
  });
  await page.goto('/all');
  const target = page.getByRole('button', { name: 'New game', exact: true });
  await expect(target).toBeVisible();
  const box = (await target.boundingBox())!;
  await page.getByRole('button', { name: 'Point at something' }).tap();
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await page.getByRole('button', { name: 'Comment on this' }).tap();
  const dialog = page.getByRole('dialog', { name: 'Executor' });
  await expect(dialog.locator('.executor-thread-pointed img')).toBeVisible({ timeout: 20_000 });
  const crop = await readPointCrop(dialog.locator('.executor-thread-pointed img'));
  await page.setViewportSize({ width: 844, height: 390 });
  await dialog.getByRole('button', { name: 'Voice', exact: true }).tap();
  await expect(dialog.locator('[part="voice-caption"]')).toHaveText(text);
  for (const name of ['Close voice', 'Talk live', 'Mute microphone', 'Send']) {
    const control = dialog.getByRole('button', { name, exact: true });
    await control.scrollIntoViewIfNeeded();
    await control.tap({ trial: true });
    const bounds = (await control.boundingBox())!;
    expect(bounds.y).toBeGreaterThanOrEqual(0);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(390);
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(844);
  }
  await dialog.getByRole('button', { name: 'Send', exact: true }).tap();
  await expect.poll(() => sent.length).toBe(1);
  expectPointUpload(uploads, crop);
  expect(sent[0]).toMatchObject({
    text,
    context: { screen: '/all', element: { component: 'GlassOrb', label: 'New game' } },
    attachments: [{ upload_id: 'up_1', kind: 'screenshot' }],
  });
});
