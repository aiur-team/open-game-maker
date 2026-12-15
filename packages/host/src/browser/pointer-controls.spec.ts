import { expect, test, type Frame, type Page } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

async function openPointerFixture(page: Page, query = '') {
  await page.goto(`/?template=pointer${query}`);
  await expect(page.getByRole('group', { name: 'Game pointer', exact: true })).toBeVisible();
  return page.frames().find((candidate) => candidate.url().includes('/pointer-game/'))!;
}

const pointerStats = (frame: Frame) => frame.evaluate(() => window.__pointerGame.stats);

async function injectPointerPad(page: Page) {
  await page.addInitScript(() => {
    window.__pointerPad = {
      connected: true,
      axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
    };
    Object.defineProperty(navigator, 'getGamepads', {
      value: () => [
        {
          ...window.__pointerPad,
          index: 0,
          id: 'pointer fixture',
          mapping: 'standard',
          timestamp: performance.now(),
        },
      ],
    });
  });
}

async function pressPointerPad(page: Page, frame: Frame, index: number, pressed: boolean) {
  const update = ({ index, pressed }: { index: number; pressed: boolean }) => {
    Object.assign(window.__pointerPad.buttons[index]!, { pressed, value: Number(pressed) });
  };
  await page.evaluate(update, { index, pressed });
  await frame.evaluate(update, { index, pressed });
}

function verifyExclusivePointer(stats: Awaited<ReturnType<typeof pointerStats>>) {
  const clicks = stats.dom.filter(({ type, button }) => type === 'mousedown' && button === 0).length;
  if (clicks !== 1 || stats.nativeActions !== 0 || stats.nativePauses !== 0) {
    throw new Error(
      `Expected one host click and no native readers, got ${clicks}/${stats.nativeActions}/${stats.nativePauses}`,
    );
  }
}

test.describe('pointer fixture desktop', () => {
  test.use({ viewport: { width: 1000, height: 600 }, isMobile: false, hasTouch: false });

  test('maps a captured mouse drag and supports keyboard, wheel and Escape', async ({ page }) => {
    const frame = await openPointerFixture(page, '&fit=1&preview=1');
    const surface = page.getByRole('group', { name: 'Game pointer', exact: true });
    await surface.evaluate((element) => {
      const { left, top, width, height } = element.getBoundingClientRect();
      for (const fraction of [0.1, 0.2, 0.3]) {
        element.dispatchEvent(
          new PointerEvent('pointermove', {
            pointerType: 'mouse',
            pointerId: 1,
            clientX: left + width * fraction,
            clientY: top + height * 0.25,
          }),
        );
      }
    });
    await expect
      .poll(async () =>
        (await pointerStats(frame)).samples.filter(({ kind }) => kind === 'move').map(({ position }) => position),
      )
      .toEqual([{ x: 0.3, y: 0.25 }]);
    await page.mouse.move(500, 300);
    await page.mouse.down();
    await page.mouse.move(1200, 580, { steps: 3 });
    await page.mouse.up();
    await expect
      .poll(async () => (await pointerStats(frame)).samples.filter(({ kind }) => kind === 'up').length)
      .toBe(1);
    const drag = (await pointerStats(frame)).samples;
    expect(drag.find(({ kind }) => kind === 'down')).toMatchObject({
      position: { x: 0.5, y: 0.5 },
      button: 0,
      buttons: 1,
    });
    expect(drag.find(({ kind }) => kind === 'up')).toMatchObject({ position: { x: 1, y: 1 }, button: 0, buttons: 0 });
    expect(drag.filter(({ kind }) => kind === 'down')).toHaveLength(1);
    expect(drag.some(({ kind, buttons }) => kind === 'move' && buttons === 1)).toBe(true);
    await page.mouse.move(600, 280);
    await page.mouse.wheel(0, -20);
    await surface.focus();
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('KeyQ');
    await expect
      .poll(async () => (await pointerStats(frame)).samples.filter(({ kind }) => kind === 'zoom').length)
      .toBe(1);
    await expect
      .poll(
        async () =>
          (await pointerStats(frame)).dom.filter(({ type, button }) => type === 'mousedown' && button === 2).length,
      )
      .toBe(1);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Menu' })).toHaveAttribute('aria-pressed', 'true');
    await expect(surface).toBeHidden();
    await expect.poll(async () => (await pointerStats(frame)).pauses).toBe(1);
    expect((await pointerStats(frame)).nativePauses).toBe(0);
  });
});

test.describe('approved PC pointer controls', () => {
  test.use({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false });

  test('walks and looks with one PC rig, maps both mouse buttons and pauses once', async ({ page }) => {
    const frame = await openPointerFixture(page, '&pc=1');
    const surface = page.getByRole('group', { name: 'Game pointer', exact: true });
    const legend = page.getByRole('group', { name: 'PC controls', exact: true });
    await expect(legend).toBeVisible();
    await expect(legend).toHaveText(/Walk\s*Look\s*Attack\s*Block/);
    await expect(page.locator('.ogm-pointer-cursor')).toBeHidden();
    await expect(page.getByRole('button', { name: 'Click', exact: true })).toBeHidden();
    await expect(page.getByRole('button', { name: 'Menu' })).toBeVisible();

    await expect(surface).toBeFocused();
    await page.keyboard.down('KeyW');
    await expect.poll(async () => (await pointerStats(frame)).pcActions.move).toEqual({ x: 0, y: -1 });
    await page.mouse.move(720, 460);
    await page.mouse.move(750, 438, { steps: 3 });
    await expect
      .poll(async () =>
        (await pointerStats(frame)).pcFrames.some(({ actions, relativeLook }) => {
          const look = actions.look;
          return relativeLook === 'look' && typeof look === 'object' && look.x > 0 && look.y < 0;
        }),
      )
      .toBe(true);
    await expect.poll(async () => (await pointerStats(frame)).pcActions.look).toBeUndefined();

    await page.mouse.down({ button: 'left' });
    await expect.poll(async () => (await pointerStats(frame)).pcActions.attack).toBe(true);
    await page.mouse.down({ button: 'right' });
    await expect
      .poll(async () => (await pointerStats(frame)).pcActions)
      .toMatchObject({
        move: { x: 0, y: -1 },
        attack: true,
        block: true,
      });
    await page.mouse.up({ button: 'left' });
    await expect.poll(async () => (await pointerStats(frame)).pcActions).toMatchObject({ attack: false, block: true });
    await page.keyboard.press('Escape');
    await page.mouse.up({ button: 'right' });
    await page.keyboard.up('KeyW');
    await expect(page.getByRole('button', { name: 'Menu' })).toHaveAttribute('aria-pressed', 'true');
    await expect(surface).toBeHidden();
    await expect.poll(async () => (await pointerStats(frame)).pauses).toBe(1);
    const stats = await pointerStats(frame);
    expect(stats.pcFrames.filter(({ cancelPending }) => cancelPending)).toEqual([
      expect.objectContaining({ actions: { move: { x: 0, y: 0 }, attack: false, block: false } }),
    ]);
    expect(stats.samples).toEqual([]);
    expect(stats.nativeActions).toBe(0);
    expect(stats.nativePauses).toBe(0);
  });

  test('requires a fresh walk key press after losing surface focus', async ({ page }) => {
    const frame = await openPointerFixture(page, '&pc=1');
    const surface = page.getByRole('group', { name: 'Game pointer', exact: true });
    await surface.focus();
    await page.keyboard.down('KeyW');
    await expect.poll(async () => (await pointerStats(frame)).pcActions.move).toEqual({ x: 0, y: -1 });
    await page.getByRole('button', { name: 'Menu' }).focus();
    await expect.poll(async () => (await pointerStats(frame)).pcActions.move).toEqual({ x: 0, y: 0 });
    await surface.focus();
    await page.keyboard.down('KeyW');
    await page.keyboard.up('KeyW');
    const frames = (await pointerStats(frame)).pcFrames;
    const canceled = frames.findIndex(({ cancelPending }) => cancelPending);
    expect(frames.slice(canceled + 1).every(({ actions }) => (actions.move as { y: number }).y === 0)).toBe(true);
    await page.keyboard.down('KeyW');
    await expect.poll(async () => (await pointerStats(frame)).pcActions.move).toEqual({ x: 0, y: -1 });
    await page.keyboard.up('KeyW');
  });
});

for (const viewport of [
  { width: 390, height: 844 },
  { width: 844, height: 390 },
  { width: 820, height: 1180 },
]) {
  test(`pointer fixture touch and safe controls at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const frame = await openPointerFixture(page);
    const pointer = page.getByRole('group', { name: 'Game pointer', exact: true });
    const names = ['Click', 'Right-click', 'Drag', 'Zoom in', 'Zoom out'];
    for (const name of names) {
      const region = await page.getByRole('button', { name, exact: true }).boundingBox();
      expect(region).not.toBeNull();
      expect(region!.width).toBeGreaterThanOrEqual(44);
      expect(region!.height).toBeGreaterThanOrEqual(44);
      expect(region!.x).toBeGreaterThanOrEqual(0);
      expect(region!.x + region!.width).toBeLessThanOrEqual(viewport.width);
      expect(region!.y + region!.height).toBeLessThanOrEqual(viewport.height);
    }
    await page.getByRole('button', { name: 'Click', exact: true }).tap();
    await page.getByRole('button', { name: 'Right-click', exact: true }).tap();
    await page.getByRole('button', { name: 'Zoom in', exact: true }).tap();
    await page.getByRole('button', { name: 'Drag', exact: true }).tap();
    await expect(page.getByRole('button', { name: 'Drag', exact: true })).toHaveAttribute('aria-pressed', 'true');
    const point = { pointerType: 'touch', pointerId: 7, isPrimary: true, clientX: 40, clientY: 140 };
    await pointer.dispatchEvent('pointerdown', point);
    await pointer.dispatchEvent('pointermove', { ...point, clientX: 70, clientY: 160 });
    await pointer.dispatchEvent('pointerup', { ...point, clientX: 70, clientY: 160 });
    await frame.evaluate(() => window.__pointerGame.hide());
    await expect(pointer).toBeHidden();
    await expect
      .poll(async () => (await pointerStats(frame)).samples.filter(({ kind }) => kind === 'cancel').length)
      .toBe(1);
    const samples = (await pointerStats(frame)).samples;
    expect(samples.some(({ kind, button }) => kind === 'down' && button === 2)).toBe(true);
    expect(samples.some(({ kind, buttons }) => kind === 'move' && buttons === 1)).toBe(true);
    expect(samples.filter(({ kind }) => kind === 'zoom')).toHaveLength(1);
  });
}

test('pointer fixture gamepad yields one engine click, cancel, and host pause', async ({ page }) => {
  await injectPointerPad(page);
  const frame = await openPointerFixture(page, '&preview=1');
  await page.evaluate(() => {
    window.__pointerPad.axes[0] = 0.7;
  });
  await expect(page.getByLabel('Gamepad pointer controls')).toBeVisible();
  await pressPointerPad(page, frame, 0, true);
  await expect
    .poll(async () => (await pointerStats(frame)).dom.filter(({ type }) => type === 'mousedown').length)
    .toBe(1);
  await page.evaluate(() => {
    window.__pointerPad.connected = false;
  });
  await expect
    .poll(async () => (await pointerStats(frame)).samples.filter(({ kind }) => kind === 'cancel').length)
    .toBe(1);
  await pressPointerPad(page, frame, 0, false);
  await page.evaluate(() => {
    window.__pointerPad.axes[0] = 0;
    window.__pointerPad.connected = true;
  });
  await pressPointerPad(page, frame, 9, true);
  await expect.poll(async () => (await pointerStats(frame)).pauses).toBe(1);
  verifyExclusivePointer(await pointerStats(frame));
});

test('pointer fixture conformance rejects a deliberately unsuppressed native reader', async ({ page }) => {
  await injectPointerPad(page);
  const frame = await openPointerFixture(page, '&nosuppress=1');
  await pressPointerPad(page, frame, 0, true);
  await expect.poll(async () => (await pointerStats(frame)).nativeActions).toBe(1);
  await expect
    .poll(async () => (await pointerStats(frame)).dom.filter(({ type }) => type === 'mousedown').length)
    .toBe(1);
  const stats = await pointerStats(frame);
  expect(() => verifyExclusivePointer(stats)).toThrow(/no native readers/);
});
