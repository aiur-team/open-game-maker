import { expect, test } from '@playwright/test';

type HostWindow = Window & {
  __signalHost?: { messages: { t: string }[]; send(type: string, payload?: object): void };
  __signalDrift?: { audio?: AudioContext };
};

/*
 * The browser's usual rule, where a tap on the page around a frame that may play sound counts for it (#3708). The other
 * specs force the strictest rule, which takes only a tap inside the frame.
 */
test.use({
  launchOptions: async ({ launchOptions }, use) =>
    use({
      ...launchOptions,
      args: launchOptions.args?.map((arg) =>
        arg.replace('=user-gesture-required', '=document-user-activation-required'),
      ),
    }),
});

test('a press the host passes on starts the sound of a game nobody has touched', async ({ page }) => {
  /* Playwright's evaluate counts as a gesture in the frame it runs in, so the frame reports by itself. */
  const heard: string[] = [];
  page.on('console', (message) => heard.push(message.text()));
  await page.addInitScript(() => {
    if (window === top) return;
    setInterval(() => {
      const context = (window as HostWindow).__signalDrift?.audio;
      if (!context) return;
      const bridge = Reflect.get(window, Symbol.for('gm.sdk.shim-jsloop.v1'));
      const gain = bridge.audio.destination(context).gain.value.toFixed(2);
      console.log(`audio ${context.state} ${gain} touched=${navigator.userActivation.hasBeenActive}`);
    }, 50);
  });
  const send = (type: string, payload: object = {}) =>
    page.evaluate(([t, p]) => (window as HostWindow).__signalHost!.send(t, p), [type, payload] as const);
  const got = (type: string) =>
    page.evaluate((t) => !!(window as HostWindow).__signalHost?.messages.some((m) => m.t === t), type);

  await page.goto('/');
  await expect.poll(() => got('ready')).toBe(true);
  /* The app's own screens took a tap before the game: one on the page around the frame, never in it. */
  await page.evaluate(() => {
    const around = document.body.appendChild(document.createElement('button'));
    around.textContent = 'Play';
    around.style.cssText = 'position: fixed; z-index: 1';
  });
  await page.getByRole('button', { name: 'Play' }).click();
  await send('lifecycle.resume');
  await expect.poll(() => got('load.frame')).toBe(true);
  /* The controller's button, down and up: the game makes its sound on the press. */
  for (const launch of [true, false])
    await send('input.frame', { playerIndex: 0, tick: 1, source: 'gamepad', actions: { launch } });
  await expect.poll(() => heard).toContain('audio running 0.35 touched=false');
});
