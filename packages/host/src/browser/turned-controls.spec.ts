import { existsSync } from 'node:fs';
import { chromium, expect, test, webkit, type Page } from '@playwright/test';

/* A control set may name another one for a screen wider than tall, and the host swaps them as the phone turns (#4189). */
const upright = { width: 390, height: 844 };
const sideways = { width: 844, height: 390 };
const button = (action: string) => ({ action, icon: action, label: action, behavior: 'hold' });
const inputs = {
  actions: { move: 'stick', jump: 'button', use: 'button', run: 'button' },
  controls: {
    gameplay: { layout: 'stick', stick: 'move', buttons: [button('jump'), button('use')], landscape: 'low' },
    low: { layout: 'tap', buttons: [button('use'), button('run')] },
    menu: { layout: 'dpad', stick: 'move', buttons: [button('use')] },
  },
};

async function open(page: Page) {
  await page.route('**/*', (route) =>
    new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort(),
  );
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => window.__host.ready.length)).toBe(1);
  await page.evaluate((declared) => {
    const { overlay } = window.__host.frame;
    overlay.setInputs(declared as Parameters<typeof overlay.setInputs>[0], 'stick');
    overlay.setLayout('gameplay');
    overlay.noteTouchInput();
  }, inputs);
  const shown = () =>
    page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('[data-action], [data-stick]')]
        .filter((control) => control.getBoundingClientRect().width > 0)
        .map((control) => control.dataset.action ?? control.dataset.stick),
    );
  const layout = (name: string) => page.evaluate((name) => window.__host.frame.overlay.setLayout(name), name);
  const down = (action: string) =>
    page.evaluate((action) => {
      const control = document.querySelector(`[data-action="${action}"]`)!;
      control.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 7, pointerType: 'touch', bubbles: true }));
    }, action);
  const held = () =>
    page.evaluate(() => {
      const { actions } = window.__host.frame.overlay as unknown as { actions: Record<string, unknown> };
      return Object.keys(actions).filter((action) => actions[action] === true);
    });
  return { shown, layout, down, held };
}

for (const engine of [chromium, webkit]) {
  test(`${engine.name()} swaps the controls as the phone turns`, async ({ baseURL }) => {
    // CI installs WebKit for this suite, so a missing browser there is a failure, not a skip.
    const ci = Boolean(
      // eslint-disable-next-line no-restricted-properties
      process.env.CI,
    );
    test.skip(engine === webkit && !ci && !existsSync(webkit.executablePath()), 'WebKit is not installed');
    // The config's launch arguments are Chromium's, and WebKit does not start with them.
    const browser = await engine.launch(engine === webkit ? { args: [] } : {});
    try {
      const page = await browser.newPage({ baseURL, viewport: upright, hasTouch: true, isMobile: true });
      const { shown, layout, down, held } = await open(page);
      const play = ['move', 'jump', 'use'];
      const low = ['use', 'run'];
      expect(await shown()).toEqual(play);

      /* `use` stands on both screens, and still a press never carries over. */
      await down('use');
      expect(await held()).toEqual(['use']);
      await page.setViewportSize(sideways);
      await expect.poll(shown).toEqual(low);
      expect(await held()).toEqual([]);

      /* A set without another one stays as it is, and so does what is held on it. */
      await layout('menu');
      expect(await shown()).toEqual(['move', 'use']);
      await down('use');
      await page.setViewportSize(upright);
      await page.waitForTimeout(300);
      expect(await shown()).toEqual(['move', 'use']);
      expect(await held()).toEqual(['use']);
      await layout('gameplay');
      expect(await shown()).toEqual(play);

      /* Turned while the game shows no controls: they come back for the screen as it is then. */
      await layout('none');
      await page.setViewportSize(sideways);
      await page.waitForTimeout(300);
      await layout('gameplay');
      await expect.poll(shown).toEqual(low);

      /* The game may still pick the other set itself. */
      await layout('low');
      await page.setViewportSize(upright);
      await page.waitForTimeout(300);
      expect(await shown()).toEqual(low);
    } finally {
      await browser.close();
    }
  });
}
