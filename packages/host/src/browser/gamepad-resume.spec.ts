import { expect, test } from '@playwright/test';

interface ResumeHarness {
  pauseAnimation: boolean;
  reads: number;
  pads: Pick<Gamepad, 'id' | 'index' | 'connected' | 'mapping' | 'axes' | 'buttons' | 'timestamp'>[];
}

declare global {
  interface Window {
    __resumeHarness: ResumeHarness;
  }
}

test.use({ viewport: { width: 1280, height: 800 }, hasTouch: true });

test.beforeEach(async ({ page }) => {
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    return url.hostname === '127.0.0.1' && ['4173', '4174'].includes(url.port) ? route.continue() : route.abort();
  });
});

test('scans for a Deck pad on resume before an animation frame and stops on disposal', async ({ page }) => {
  await page.addInitScript(() => {
    if (window !== window.top) return;
    const harness: ResumeHarness = { pauseAnimation: false, reads: 0, pads: [] };
    window.__resumeHarness = harness;
    Object.defineProperty(navigator, 'getGamepads', {
      value() {
        harness.reads += 1;
        return harness.pads;
      },
    });
    const requestFrame = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (callback) =>
      requestFrame((at) => {
        if (!harness.pauseAnimation) callback(at);
      });
  });
  await page.goto('/?template=menu&controls=gameplay');
  await expect.poll(() => page.evaluate(() => window.__host.ready.length)).toBe(1);

  const result = await page.evaluate(() => {
    const { frame } = window.__host;
    const harness = window.__resumeHarness;
    harness.pauseAnimation = true;
    const pressedBy: number[] = [];
    frame.gamepads.onFrame(({ playerIndex, actions }) => {
      if (actions.attack === true) pressedBy.push(playerIndex);
    });
    const readsBeforeResume = harness.reads;
    harness.pads = [
      {
        id: 'Steam Virtual Gamepad (STANDARD GAMEPAD Vendor: 28de Product: 11ff)',
        index: 0,
        connected: true,
        mapping: 'standard',
        axes: [0, 0, 0, 0],
        buttons: [{ pressed: true, touched: true, value: 1 }],
        timestamp: performance.now(),
      },
    ];
    document.dispatchEvent(new Event('resume'));
    const readsAfterResume = harness.reads;
    frame.dispose();
    document.dispatchEvent(new Event('resume'));
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));

    return {
      pressedBy,
      resumeScans: readsAfterResume - readsBeforeResume,
      disposedScans: harness.reads - readsAfterResume,
    };
  });
  expect(result.pressedBy).toEqual([0]);
  expect(result.resumeScans).toBeGreaterThan(0);
  expect(result.disposedScans).toBe(0);
});

test('restores Deck controls after a cross-origin touch and hides them on a fresh controller press', async ({
  page,
}) => {
  await page.addInitScript(() => {
    if (window !== window.top) return;
    const harness: ResumeHarness = { pauseAnimation: false, reads: 0, pads: [] };
    window.__resumeHarness = harness;
    Object.defineProperty(navigator, 'getGamepads', { value: () => harness.pads });
  });
  await page.goto('/?template=menu&controls=gameplay');
  await expect.poll(() => page.evaluate(() => window.__host.ready.length)).toBe(1);

  const pressedBy = await page.evaluate(() => {
    const harness = window.__resumeHarness;
    const frames: number[] = [];
    window.__host.frame.gamepads.onFrame(({ playerIndex, actions }) => {
      if (actions.attack === true) frames.push(playerIndex);
    });
    const fake = (index: number, id: string) => ({
      index,
      id,
      connected: true,
      mapping: 'standard' as const,
      axes: [0, 0, 0, 0],
      buttons: [{ pressed: true, touched: true, value: 1 }],
      timestamp: performance.now(),
    });
    harness.pads = [fake(0, 'Steam Virtual Gamepad (STANDARD GAMEPAD Vendor: 28de Product: 11ff)')];
    document.dispatchEvent(new Event('resume'));
    return frames;
  });
  expect(pressedBy).toEqual([0]);
  const overlayHidden = () =>
    page.evaluate(() => (window.__host.frame.iframe.nextElementSibling as HTMLElement).hidden);
  await expect.poll(overlayHidden).toBe(true);

  const gameBounds = await page.locator('iframe[title="Game"]').boundingBox();
  expect(gameBounds).not.toBeNull();
  await page.touchscreen.tap(gameBounds!.x + gameBounds!.width / 2, gameBounds!.y + gameBounds!.height / 2);
  await expect.poll(overlayHidden).toBe(false);
  await page.evaluate(() => window.__host.frame.gamepads.poll(performance.now()));
  expect(await overlayHidden()).toBe(false);
  await page.mouse.click(gameBounds!.x + gameBounds!.width / 2, gameBounds!.y + gameBounds!.height / 2);
  await expect.poll(overlayHidden).toBe(true);
  await page.touchscreen.tap(gameBounds!.x + gameBounds!.width / 2, gameBounds!.y + gameBounds!.height / 2);
  await expect.poll(overlayHidden).toBe(false);
  await page.keyboard.press('KeyW');
  await expect.poll(overlayHidden).toBe(true);
  await page.touchscreen.tap(gameBounds!.x + gameBounds!.width / 2, gameBounds!.y + gameBounds!.height / 2);
  await expect.poll(overlayHidden).toBe(false);

  await page.evaluate(() => {
    const harness = window.__resumeHarness;
    harness.pads = harness.pads.map((pad) => ({
      ...pad,
      buttons: [{ pressed: false, touched: false, value: 0 }],
    }));
    window.__host.frame.gamepads.poll(performance.now());
    harness.pads = harness.pads.map((pad) => ({
      ...pad,
      buttons: [{ pressed: true, touched: true, value: 1 }],
    }));
    window.__host.frame.gamepads.poll(performance.now());
  });
  await expect.poll(overlayHidden).toBe(true);

  const secondPlayer = await page.evaluate(() => {
    const harness = window.__resumeHarness;
    harness.pads = harness.pads.map((pad) => ({
      ...pad,
      buttons: [{ pressed: false, touched: false, value: 0 }],
    }));
    harness.pads.push({
      index: 1,
      id: 'Other controller',
      connected: true,
      mapping: 'standard',
      axes: [0, 0, 0, 0],
      buttons: [{ pressed: true, touched: true, value: 1 }],
      timestamp: performance.now(),
    });
    const players: number[] = [];
    window.__host.frame.gamepads.onFrame(({ playerIndex, actions }) => {
      if (actions.attack === true) players.push(playerIndex);
    });
    window.__host.frame.gamepads.poll(performance.now());
    return players;
  });
  expect(secondPlayer).toEqual([1]);
});

test('restores Deck controls when an older game without touch reporting is tapped', async ({ page }) => {
  await page.addInitScript(() => {
    if (window !== window.top) return;
    const harness: ResumeHarness = { pauseAnimation: false, reads: 0, pads: [] };
    window.__resumeHarness = harness;
    Object.defineProperty(navigator, 'getGamepads', { value: () => harness.pads });
  });
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => window.__host.ready.length)).toBe(1);
  await page.evaluate(() => {
    window.__resumeHarness.pads = [
      {
        index: 0,
        id: 'Valve Controller (Vendor: 28de Product: 1205)',
        connected: true,
        mapping: 'standard',
        axes: [0, 0, 0, 0],
        buttons: [{ pressed: true, touched: true, value: 1 }],
        timestamp: performance.now(),
      },
    ];
    window.__host.frame.gamepads.poll(performance.now());
  });
  const overlayHidden = () =>
    page.evaluate(() => (window.__host.frame.iframe.nextElementSibling as HTMLElement).hidden);
  await expect.poll(overlayHidden).toBe(true);
  await page.frameLocator('iframe[title="Game"]').locator('#canvas').tap();
  await expect.poll(overlayHidden).toBe(false);
});
