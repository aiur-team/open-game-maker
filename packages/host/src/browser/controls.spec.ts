import { expect, test, type Page } from '@playwright/test';

// Kevin's iPhone (#1298): the controls covered Dusk Helm's loading screen and the PLAY plaque on its title.
test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

const controls = '[data-stick], [data-action]';

async function open(page: Page, query: string) {
  await page.goto(`/?template=menu&${query}`);
  const game = page.frameLocator('iframe[title="Game"]');
  await expect(game.locator('#play')).toBeVisible();
  const frame = page.frames().find((candidate) => candidate.url().includes('/g/menu-game/'))!;
  return { game, frame };
}

test('no controls cover the game while it loads, and they appear with its first frame', async ({ page }) => {
  const { frame } = await open(page, 'hold=1');
  await expect.poll(() => page.evaluate(() => window.__host.ready.length)).toBe(1);
  await expect(page.locator(controls).first()).toBeHidden();
  await page.screenshot({ path: test.info().outputPath('loading.png') });
  await frame.evaluate(() => window.__drawFirstFrame());
  await expect(page.locator('[data-stick="move"]')).toBeVisible();
});

test('a title that asks for none shows no controls, and play shows them all', async ({ page }) => {
  const { game, frame } = await open(page, 'controls=none');
  /* Past loading, so the controls are hidden by the title's layout and not by the loading hold. */
  await expect.poll(() => page.evaluate(() => window.__host.loads.includes('load.frame'))).toBe(true);
  await expect(page.locator(controls)).toHaveCount(4);
  for (const control of await page.locator(controls).all()) await expect(control).toBeHidden();
  await page.screenshot({ path: test.info().outputPath('title.png') });
  await game.locator('#play').tap();
  await expect.poll(() => frame.evaluate(() => window.__started)).toBe(true);
  for (const selector of ['[data-stick="move"]', '[data-action="attack"]', '[data-action="block"]']) {
    await expect(page.locator(selector)).toBeVisible();
  }
  await page.screenshot({ path: test.info().outputPath('gameplay.png') });
});

test('a menu layout keeps the stick, A and B and hides the rest', async ({ page }) => {
  await open(page, 'controls=menu');
  await expect(page.locator('[data-stick="move"]')).toBeVisible();
  await expect(page.locator('[data-action="attack"]')).toBeVisible();
  await expect(page.locator('[data-action="charge"]')).toBeVisible();
  await expect(page.locator('[data-action="block"]')).toBeHidden();
});

for (const { title, profile, claim, pause } of [
  { title: 'Start', profile: 'generic-standard', claim: 0, pause: 9 },
  { title: 'Miyoo Menu', profile: 'miyoo-mini-flip', claim: 2, pause: 16 },
]) {
  test(`${title} emits a single host pause`, async ({ page }) => {
    await page.addInitScript(() => {
      if (window.top !== window) return;
      const buttons = Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 }));
      const pad = {
        id: 'controls-spec-pad',
        index: 0,
        connected: true,
        mapping: 'standard',
        timestamp: 0,
        axes: [0, 0, 0, 0],
        buttons,
      };
      Object.defineProperty(navigator, 'getGamepads', { value: () => [pad] });
    });
    await open(page, `controls=menu&profile=${profile}`);
    const setButton = (index: number, down: boolean) =>
      page.evaluate(
        async ({ index, down }) => {
          const button = navigator.getGamepads()[0]!.buttons[index]!;
          Object.assign(button, { pressed: down, touched: down, value: Number(down) });
          await new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
        },
        { index, down },
      );
    await setButton(claim, true);
    await setButton(claim, false);
    expect(await page.evaluate(() => window.__host.system)).toEqual([]);
    await setButton(pause, true);
    await expect.poll(() => page.evaluate(() => window.__host.system)).toEqual(['pause']);
    await setButton(pause, true);
    await setButton(pause, false);
    expect(await page.evaluate(() => window.__host.system)).toEqual(['pause']);
  });
}

for (const viewport of [
  { width: 390, height: 844 },
  { width: 844, height: 390 },
]) {
  test(`declared D-pad and three actions fit without overlap at ${viewport.width}x${viewport.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await open(page, 'controls=gameplay');
    // The fixture omits the viewport meta tag supplied by the real shell.
    await page.evaluate(() => {
      const meta = document.createElement('meta');
      meta.name = 'viewport';
      meta.content = 'width=device-width, initial-scale=1';
      document.head.append(meta);
    });
    await expect.poll(() => page.evaluate(() => window.__host.ready.length)).toBe(1);
    await page.evaluate(() => {
      const overlay = window.__host.frame.overlay;
      overlay.setInputs(
        {
          actions: { move: 'stick', attack: 'button', block: 'button', run: 'button' },
          controls: {
            gameplay: {
              layout: 'dpad',
              stick: 'move',
              buttons: [
                { action: 'attack', icon: 'attack', label: 'Attack', behavior: 'tap' },
                { action: 'block', icon: 'block', label: 'Block', behavior: 'hold' },
                { action: 'run', icon: 'run', label: 'Run', behavior: 'hold' },
              ],
            },
          },
        },
        'stick',
      );
      overlay.setLayout('gameplay');
    });
    const elements = page.locator('[data-ogm-dpad] [data-direction], [data-action]');
    await expect(elements).toHaveCount(7);
    const boxes = await elements.evaluateAll((nodes) =>
      nodes.map((node) => {
        const rect = node.getBoundingClientRect();
        return {
          left: rect.left,
          top: rect.top,
          right: rect.right,
          bottom: rect.bottom,
          width: rect.width,
          height: rect.height,
        };
      }),
    );
    for (const [index, box] of boxes.entries()) {
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.left).toBeGreaterThanOrEqual(0);
      expect(box.top).toBeGreaterThanOrEqual(0);
      expect(box.right).toBeLessThanOrEqual(viewport.width);
      expect(box.bottom).toBeLessThanOrEqual(viewport.height);
      for (const other of boxes.slice(index + 1)) {
        expect(
          box.right <= other.left || other.right <= box.left || box.bottom <= other.top || other.bottom <= box.top,
        ).toBe(true);
      }
    }
  });
}

/* Kevin (#1542): a thumb anywhere in the lower-left anchors the stick there; at rest it is barely visible. */
test('a thumb anywhere in the lower-left re-centres the stick under it, and release puts it back', async ({ page }) => {
  await open(page, 'controls=gameplay');
  // The fixture omits the viewport meta tag supplied by the real shell.
  await page.evaluate(() => {
    const meta = document.createElement('meta');
    meta.name = 'viewport';
    meta.content = 'width=device-width, initial-scale=1';
    document.head.append(meta);
  });
  const stick = page.locator('[data-stick="move"]');
  await expect(stick).toBeVisible();
  const zone = (await page.locator('[data-ogm-stick-zone="move"]').boundingBox())!;
  expect(zone).toMatchObject({ x: 0, width: 195, height: 422 });
  const centre = async () => {
    const box = (await stick.boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const rest = await centre();
  await expect(stick).toHaveCSS('opacity', '0.2');
  await page.screenshot({ path: test.info().outputPath('rest.png') });

  const cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x?: number, y?: number) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y: y!, id: 1 }] });
  /* Well away from the stick's resting spot, still inside the zone. */
  const thumb = { x: 150, y: 520 };
  await touch('touchStart', thumb.x, thumb.y);
  await expect(stick).toHaveCSS('opacity', '1');
  const anchored = await centre();
  expect(Math.abs(anchored.x - thumb.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(anchored.y - thumb.y)).toBeLessThanOrEqual(1);
  await touch('touchMove', thumb.x + 40, thumb.y - 10);
  const nub = await stick.locator('span').boundingBox();
  expect(nub!.x + nub!.width / 2 - thumb.x).toBeGreaterThan(30);
  await page.screenshot({ path: test.info().outputPath('active.png') });

  await touch('touchEnd');
  await expect(stick).toHaveCSS('opacity', '0.2');
  expect(await centre()).toEqual(rest);
});

/* On a phone the left thumb steers while the right thumb holds a button; neither may take the other's touch. */
test('a button held by the other thumb leaves the floating stick steering', async ({ page }) => {
  await open(page, 'controls=gameplay');
  // The fixture omits the viewport meta tag supplied by the real shell.
  await page.evaluate(() => {
    const meta = document.createElement('meta');
    meta.name = 'viewport';
    meta.content = 'width=device-width, initial-scale=1';
    document.head.append(meta);
  });
  const stick = page.locator('[data-stick="move"]');
  await expect(stick).toBeVisible();
  const attack = (await page.locator('[data-action="attack"]').boundingBox())!;
  const button = { x: attack.x + attack.width / 2, y: attack.y + attack.height / 2, id: 2 };
  const cdp = await page.context().newCDPSession(page);
  const touches = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: { x: number; y: number; id: number }[]) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  await touches('touchStart', [{ x: 150, y: 520, id: 1 }]);
  await touches('touchStart', [{ x: 150, y: 520, id: 1 }, button]);
  await touches('touchMove', [{ x: 190, y: 520, id: 1 }, button]);
  await expect(stick).toHaveCSS('opacity', '1');
  const nub = (await stick.locator('span').boundingBox())!;
  expect(nub.x + nub.width / 2 - 150).toBeGreaterThan(30);
  await touches('touchEnd', [{ x: 190, y: 520, id: 1 }]);
  await touches('touchEnd', []);
  await expect(stick).toHaveCSS('opacity', '0.2');
});

/* Kevin, 2026-12-10 (open-games #1730): a heart and a flame button at the mid left and mid right of the HUD (#2395). */
for (const viewport of [
  { width: 390, height: 844 },
  { width: 844, height: 390 },
]) {
  for (const hand of ['right', 'left'] as const) {
    test(`heart and flame clear both floating sticks and Block at ${viewport.width}x${viewport.height}, ${hand} hand`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await open(page, 'controls=gameplay');
      // The fixture omits the viewport meta tag supplied by the real shell.
      await page.evaluate(() => {
        const meta = document.createElement('meta');
        meta.name = 'viewport';
        meta.content = 'width=device-width, initial-scale=1, viewport-fit=cover';
        document.head.append(meta);
      });
      const cdp = await page.context().newCDPSession(page);
      const insets =
        viewport.width > viewport.height
          ? { top: 8, left: 28, right: 36, bottom: 18 }
          : { top: 32, left: 8, right: 12, bottom: 20 };
      await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets });
      await expect.poll(() => page.evaluate(() => window.__host.ready.length)).toBe(1);
      await page.evaluate((side) => {
        const overlay = window.__host.frame.overlay;
        overlay.setInputs(
          {
            actions: { move: 'stick', aim: 'stick', attack: 'button', block: 'button', heal: 'button', fire: 'button' },
            controls: {
              gameplay: {
                layout: 'two-stick',
                stick: 'move',
                secondStick: 'aim',
                secondStickMode: 'floating',
                secondStickTap: 'attack',
                buttons: [
                  { action: 'block', icon: 'block', label: 'Block', behavior: 'hold', position: 'bottom-center' },
                  { action: 'heal', icon: 'heart', label: 'Health potion', behavior: 'tap', position: 'mid-left' },
                  { action: 'fire', icon: 'flame', label: 'Fire potion', behavior: 'tap', position: 'mid-right' },
                ],
              },
            },
          },
          'two-stick',
        );
        overlay.setTouchSide(side);
        overlay.setLayout('gameplay');
        overlay.setBadges({ heal: 2, fire: 0 });
      }, hand);
      const box = async (selector: string) => {
        const rect = (await page.locator(selector).boundingBox())!;
        return { left: rect.x, top: rect.y, right: rect.x + rect.width, bottom: rect.y + rect.height };
      };
      type Box = Awaited<ReturnType<typeof box>>;
      const apart = (a: Box, b: Box) =>
        a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
      const center = (rect: Box) => ({ x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2 });
      const heart = await box('[data-action="heal"]');
      const flame = await box('[data-action="fire"]');
      const [heartSide, flameSide] = hand === 'right' ? (['left', 'right'] as const) : (['right', 'left'] as const);
      const moveZone = await box('[data-ogm-stick-zone="move"]');
      const aimZone = await box('[data-ogm-stick-zone="aim"]');
      for (const [mid, side] of [
        [heart, heartSide],
        [flame, flameSide],
      ] as const) {
        expect(mid.right - mid.left).toBeCloseTo(56, 1);
        expect(side === 'left' ? mid.left : viewport.width - mid.right).toBeCloseTo(24 + insets[side], 1);
        /* Leave a gap below the 50px shell Menu and Back orbs, positioned 12px below the safe top. */
        expect(mid.top).toBeGreaterThanOrEqual(insets.top + 74);
        expect(mid.bottom).toBeLessThanOrEqual(viewport.height);
        expect(Math.abs(center(mid).y - viewport.height / 2)).toBeLessThanOrEqual(112);
        for (const zone of [moveZone, aimZone]) expect(apart(mid, zone)).toBe(true);
      }
      expect(heart.top).toBeCloseTo(flame.top, 1);
      const others = [
        await box('[data-stick="move"]'),
        await box('[data-stick="aim"]'),
        await box('[data-action="block"]'),
      ];
      for (const other of others) {
        expect(apart(heart, other)).toBe(true);
        expect(apart(flame, other)).toBe(true);
      }
      await expect(page.locator('[data-action="fire"]')).toHaveCSS('opacity', '0.4');
      await expect(page.locator('[data-action="heal"] [data-badge]')).toHaveText('2');

      /* Hold both thumbs one pixel inside the top of their zones, then push the nubs toward the buttons. */
      const moveThumb = { x: center(heart).x, y: moveZone.top + 1, id: 1 };
      const aimThumb = { x: center(flame).x, y: aimZone.top + 1, id: 2 };
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [moveThumb] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [moveThumb, aimThumb] });
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [moveThumb, aimThumb].map((thumb) => ({ ...thumb, y: thumb.y - 60 })),
      });
      for (const [action, thumb] of [
        ['move', moveThumb],
        ['aim', aimThumb],
      ] as const) {
        const selector = `[data-stick="${action}"]`;
        await expect(page.locator(selector)).toHaveCSS('opacity', '1');
        const disc = await box(selector);
        const nub = await box(`${selector} > span`);
        expect(center(disc).x).toBeCloseTo(thumb.x, 0);
        expect(center(disc).y).toBeCloseTo(thumb.y, 0);
        expect(center(nub).y).toBeCloseTo(thumb.y - 50, 0);
        for (const potion of [heart, flame]) {
          expect(apart(potion, disc)).toBe(true);
          expect(apart(potion, nub)).toBe(true);
        }
      }
      await page.screenshot({ path: test.info().outputPath(`mid-${viewport.width}x${viewport.height}-${hand}.png`) });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    });
  }
}
