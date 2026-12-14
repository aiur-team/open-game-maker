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
