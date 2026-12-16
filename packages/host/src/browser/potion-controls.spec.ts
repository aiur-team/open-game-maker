import { expect, test, type Frame, type Locator, type Page } from '@playwright/test';

import { setPotionControls } from './potion-controls.fixture.js';

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

const portrait = { width: 390, height: 844, insets: { top: 32, bottom: 20, left: 8, right: 12 } };
const landscape = { width: 844, height: 390, insets: { top: 8, bottom: 18, left: 28, right: 36 } };
const stocked = { heal: 2, fire: 3 };

const states = [
  { name: 'portrait right stocked', screen: portrait, hand: 'right', badges: stocked, held: true },
  { name: 'portrait left stocked', screen: portrait, hand: 'left', badges: stocked, held: true },
  { name: 'portrait right empty', screen: portrait, hand: 'right', badges: { heal: 0, fire: 0 } },
  { name: 'portrait left full health', screen: portrait, hand: 'left', badges: stocked, disabled: { heal: true } },
  { name: 'landscape right stocked', screen: landscape, hand: 'right', badges: stocked, held: true },
  { name: 'landscape left stocked', screen: landscape, hand: 'left', badges: stocked, held: true },
  { name: 'landscape right empty fire', screen: landscape, hand: 'right', badges: { heal: 2, fire: 0 } },
  { name: 'landscape left full health', screen: landscape, hand: 'left', badges: stocked, disabled: { heal: true } },
  { name: 'landscape right without counts', screen: landscape, hand: 'right', badges: {} },
] as const;

type State = (typeof states)[number];
type Box = { x: number; y: number; width: number; height: number };

async function openState(page: Page, state: State): Promise<Frame> {
  await page.route('**/*', (route) =>
    new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort(),
  );
  await page.setViewportSize(state.screen);
  await page.goto('/');
  await page.addStyleTag({ content: '* { box-sizing: border-box; }' });
  await page.evaluate(() => {
    const meta = document.createElement('meta');
    meta.name = 'viewport';
    meta.content = 'width=device-width, initial-scale=1, viewport-fit=cover';
    document.head.append(meta);
  });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: state.screen.insets });
  await expect.poll(() => page.evaluate(() => window.__host.ready.length)).toBe(1);
  await setPotionControls(page, state.hand);
  await page.evaluate(({ badges, disabled }) => window.__host.frame.overlay.setButtonState({ badges, disabled }), {
    badges: state.badges,
    disabled: 'disabled' in state ? state.disabled : {},
  });
  const frame = page.frames().find((candidate) => candidate.url().includes('/g/fixture/'));
  expect(frame).toBeDefined();
  await frame!.evaluate(() => {
    document.addEventListener('pointerdown', () => {
      document.documentElement.dataset.touchLeak = 'true';
    });
    document.dispatchEvent(new PointerEvent('pointerdown'));
  });
  expect(await frame!.evaluate(() => document.documentElement.dataset.touchLeak)).toBe('true');
  return frame!;
}

async function box(locator: Locator): Promise<Box> {
  const rect = await locator.boundingBox();
  expect(rect).not.toBeNull();
  return rect!;
}

function apart(a: Box, b: Box): boolean {
  return a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
}

function center(rect: Box): { x: number; y: number } {
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

function isDisabled(state: State, action: 'heal' | 'fire'): boolean {
  const count = (state.badges as Partial<Record<'heal' | 'fire', number>>)[action];
  return count === 0 || ('disabled' in state && action === 'heal');
}

async function checkButton(page: Page, state: State, action: 'heal' | 'fire'): Promise<void> {
  const button = page.locator(`[data-action="${action}"]`);
  const count = (state.badges as Partial<Record<'heal' | 'fire', number>>)[action];
  const disabled = isDisabled(state, action);
  const side = (action === 'heal') === (state.hand === 'right') ? 'left' : 'right';
  const rect = await box(button);
  const expectedBottom = Math.min(state.screen.height / 2 + 84, state.screen.height - 130 - state.screen.insets.top);
  expect(rect.width).toBe(56);
  expect(rect.height).toBe(56);
  expect(side === 'left' ? rect.x : state.screen.width - rect.x - rect.width).toBeCloseTo(
    24 + state.screen.insets[side],
  );
  expect(state.screen.height - rect.y - rect.height).toBeCloseTo(expectedBottom);
  await expect(button).toHaveCSS('opacity', disabled ? '0.4' : '1');
  await expect(button).toHaveCSS('background-color', 'rgba(0, 0, 0, 0.35)');
  await expect(button).toHaveCSS('border-top-color', 'rgba(255, 255, 255, 0.6)');
  await expect(button).toHaveCSS('border-radius', '50%');
  await expect(button).toHaveAttribute(
    'aria-label',
    `${action === 'heal' ? 'Health' : 'Fire'} potion${count === undefined ? '' : `, ${count}`}`,
  );
  if (disabled) await expect(button).toHaveAttribute('aria-disabled', 'true');
  else await expect(button).not.toHaveAttribute('aria-disabled');
  const badge = button.locator('[data-badge]');
  if (count === undefined) await expect(badge).toHaveCount(0);
  else {
    await expect(badge).toBeVisible();
    await expect(badge).toHaveText(String(count));
    await expect(badge).toHaveCSS('background-color', 'rgba(255, 255, 255, 0.6)');
    await expect(badge).toHaveCSS('opacity', '1');
    await expect(badge).toHaveCSS('height', '20px');
    await expect(badge).toHaveCSS('min-width', '20px');
    await expect(badge).toHaveCSS('top', '-4px');
    await expect(badge).toHaveCSS('right', '-4px');
  }
  const icon = button.locator('svg');
  await expect(icon).toBeVisible();
  await expect(icon).toHaveAttribute('viewBox', action === 'heal' ? '0 0 256 256' : '0 4 256 256');
  await expect(icon).toHaveCSS('width', '28px');
  await expect(icon).toHaveCSS('height', '28px');
  await expect(icon.locator('g')).toHaveAttribute('stroke-width', '16');
  await expect(icon.locator('g')).toHaveCSS('stroke', 'rgb(255, 255, 255)');
  await expect(icon.locator('g')).toHaveCSS('fill', 'none');
  const iconCenter = center(await box(icon));
  expect(iconCenter.x).toBeCloseTo(center(rect).x);
  expect(iconCenter.y).toBeCloseTo(center(rect).y);
  await expect(icon.locator('path').first()).toHaveAttribute(
    'd',
    action === 'heal'
      ? 'M128 204 56 132a44 44 0 0 1 72-62 44 44 0 0 1 72 62Z'
      : 'M128 32c8 40 72 64 72 128a72 72 0 0 1-144 0c0-28 12-52 32-68 0 24 8 40 24 48-4-40 0-80 16-108Z',
  );
  if (action === 'fire') {
    await expect(icon.locator('path').nth(1)).toHaveAttribute(
      'd',
      'M128 216a28 28 0 0 1-28-28c0-20 28-44 28-44s28 24 28 44a28 28 0 0 1-28 28Z',
    );
  }
}

async function checkPress(page: Page, frame: Frame, action: 'heal' | 'fire', disabled: boolean): Promise<void> {
  const rect = await box(page.locator(`[data-action="${action}"]`));
  await frame.evaluate(() => {
    window.__frames.length = 0;
    delete document.documentElement.dataset.touchLeak;
  });
  const position = center(rect);
  expect(
    await page.evaluate(
      ({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-action]')?.getAttribute('data-action'),
      position,
    ),
  ).toBe(action);
  await page.touchscreen.tap(position.x, position.y);
  const wasPressed = (name: string) =>
    frame.evaluate(
      (key) => window.__frames.some((frame) => (frame as { actions: Record<string, unknown> }).actions[key] === true),
      name,
    );
  if (disabled) {
    const block = center(await box(page.locator('[data-action="block"]')));
    await page.touchscreen.tap(block.x, block.y);
    await expect.poll(() => wasPressed('block')).toBe(true);
    expect(await wasPressed(action)).toBe(false);
  } else {
    await expect
      .poll(() =>
        frame.evaluate((name) => {
          const frames = window.__frames as { actions: Record<string, unknown> }[];
          const down = frames.findIndex((value) => value.actions[name] === true);
          return down >= 0 && frames.slice(down + 1).some((value) => value.actions[name] === false);
        }, action),
      )
      .toBe(true);
  }
  expect(await frame.evaluate(() => document.documentElement.dataset.touchLeak)).toBeUndefined();
}

async function checkAimIcon(page: Page): Promise<void> {
  const nub = page.locator('[data-stick="aim"] > span');
  const icon = nub.locator('[data-icon="attack"] svg');
  await expect(icon).toBeVisible();
  const nubCenter = center(await box(nub));
  const iconBox = await box(icon);
  expect(iconBox.width).toBe(24);
  expect(iconBox.height).toBe(24);
  expect(center(iconBox).x).toBeCloseTo(nubCenter.x);
  expect(center(iconBox).y).toBeCloseTo(nubCenter.y);
}

async function checkSticks(page: Page, state: State): Promise<void> {
  const potions = await Promise.all(['heal', 'fire'].map((action) => box(page.locator(`[data-action="${action}"]`))));
  const block = await box(page.locator('[data-action="block"]'));
  expect(block.width).toBe(64);
  expect(block.height).toBe(64);
  expect(block.x).toBeCloseTo((state.screen.width - 64) / 2);
  expect(state.screen.height - block.y - block.height).toBeCloseTo(24 + state.screen.insets.bottom);
  for (const potion of potions) expect(apart(potion, block)).toBe(true);
  if (!('held' in state)) {
    for (const action of ['move', 'aim'] as const) {
      const stick = page.locator(`[data-stick="${action}"]`);
      await expect(stick).toHaveCSS('opacity', '0.2');
      const rect = await box(stick);
      const side = (action === 'move') === (state.hand === 'right') ? 'left' : 'right';
      expect(rect.width).toBe(100);
      expect(rect.height).toBe(100);
      expect(side === 'left' ? rect.x : state.screen.width - rect.x - rect.width).toBeCloseTo(
        24 + state.screen.insets[side],
      );
      expect(state.screen.height - rect.y - rect.height).toBeCloseTo(24 + state.screen.insets.bottom);
      const nub = await box(stick.locator('span').first());
      expect(nub.width).toBe(44);
      expect(nub.height).toBe(44);
      expect(center(nub).x).toBeCloseTo(center(rect).x);
      expect(center(nub).y).toBeCloseTo(center(rect).y);
      for (const potion of potions) expect(apart(potion, rect)).toBe(true);
    }
    await checkAimIcon(page);
    return;
  }
  const cdp = await page.context().newCDPSession(page);
  const zones = await Promise.all(
    ['move', 'aim'].map((action) => box(page.locator(`[data-ogm-stick-zone="${action}"]`))),
  );
  const thumbs = zones.map((zone, index) => ({
    x: potions[index]!.x + potions[index]!.width / 2,
    y: zone.y + 1,
    id: index + 1,
  }));
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: thumbs.slice(0, 1) });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: thumbs });
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: thumbs.map((thumb) => ({ ...thumb, y: thumb.y - 60 })),
  });
  for (const [index, action] of ['move', 'aim'].entries()) {
    const stick = page.locator(`[data-stick="${action}"]`);
    await expect(stick).toHaveCSS('opacity', '1');
    const ring = await box(stick);
    const nub = await box(stick.locator('span').first());
    expect(center(ring).x).toBeCloseTo(thumbs[index]!.x);
    expect(center(ring).y).toBeCloseTo(thumbs[index]!.y);
    expect(center(nub).x).toBeCloseTo(thumbs[index]!.x);
    expect(center(nub).y).toBeCloseTo(thumbs[index]!.y - 50);
    for (const part of [ring, nub]) {
      for (const potion of potions) expect(apart(potion, part)).toBe(true);
    }
  }
  await checkAimIcon(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

for (const state of states) {
  test(`approved potion controls: ${state.name}`, async ({ page }) => {
    const frame = await openState(page, state);
    for (const action of ['heal', 'fire'] as const) {
      await checkButton(page, state, action);
      await checkPress(page, frame, action, isDisabled(state, action));
    }
    await checkSticks(page, state);
    if ('disabled' in state) {
      await page.evaluate((badges) => window.__host.frame.overlay.setButtonState({ badges }), state.badges);
      await expect(page.locator('[data-action="heal"]')).not.toHaveAttribute('aria-disabled');
      await expect(page.locator('[data-action="heal"] [data-badge]')).toHaveText('2');
      await checkPress(page, frame, 'heal', false);
    }
  });
}
