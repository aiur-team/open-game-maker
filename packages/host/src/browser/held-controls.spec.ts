import { expect, test } from '@playwright/test';

/* A finger that stays down while the game changes its controls keeps its control, with real touches (#4844). */
test.use({ viewport: { width: 1024, height: 768 }, isMobile: true, hasTouch: true });

const button = (action: string) => ({ action, icon: action, label: action, behavior: 'hold' });
const inputs = {
  actions: { move: 'stick', confirm: 'button', back: 'button', jump: 'button' },
  controls: {
    menu: { layout: 'dpad', stick: 'move', buttons: [button('confirm'), button('back')] },
    gameplay: { layout: 'stick', stick: 'move', buttons: [button('jump'), button('back')] },
  },
};

test('a held direction goes on from the pad to the stick and back, until its finger lifts', async ({ page }, info) => {
  await page.route('**/*', (route) =>
    new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort(),
  );
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => window.__host.ready.length)).toBe(1);
  await page.evaluate((declared) => {
    const { overlay } = window.__host.frame;
    overlay.setOnScreenControls('show');
    overlay.setInputs(declared as unknown as Parameters<typeof overlay.setInputs>[0], 'stick');
    overlay.setLayout('menu');
    /* Every frame the game gets. */
    const { options } = overlay as unknown as { options: { onFrame(frame: { actions: object }): void } };
    const sent: object[] = ((window as unknown as { __sent: object[] }).__sent = []);
    const { onFrame } = options;
    options.onFrame = (frame) => {
      sent.push(frame.actions);
      onFrame(frame);
    };
  }, inputs);
  const centre = async (selector: string) => {
    const box = (await page.locator(selector).boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const cdp = await page.context().newCDPSession(page);
  const touch = (
    type: 'touchStart' | 'touchMove' | 'touchEnd',
    ...touchPoints: { x: number; y: number; id: number }[]
  ) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  const sent = () =>
    page.evaluate(() => (window as unknown as { __sent: { move: { x: number; y: number } }[] }).__sent.splice(0));
  const last = async () => (await sent()).at(-1);
  const layout = (name: string) => page.evaluate((name) => void window.__host.frame.overlay.setLayout(name), name);

  const pad = await centre('[data-dpad]');
  const thumb = { x: pad.x + 50, y: pad.y, id: 1 };
  const confirm = { ...(await centre('[data-action="confirm"]')), id: 2 };
  await touch('touchStart', thumb);
  await touch('touchStart', thumb, confirm);
  expect(await last()).toMatchObject({ move: { x: 1, y: 0 }, confirm: true });
  await touch('touchEnd', confirm);
  expect(await last()).toMatchObject({ move: { x: 1, y: 0 }, confirm: false });

  await layout('gameplay');
  await page.screenshot({ path: info.outputPath('held.png') });
  await expect(page.locator('[data-dpad]')).toHaveCount(0);
  /* Beyond one repeat of a held control. */
  await page.waitForTimeout(600);
  const held = await sent();
  expect(held.length).toBeGreaterThan(1);
  for (const { move } of held) expect(move).toEqual({ x: 1, y: 0 });
  await touch('touchMove', { ...thumb, x: thumb.x - 50, y: thumb.y + 50 });
  expect((await last())!.move).toEqual({ x: 0, y: 1 });

  await layout('menu');
  expect((await last())!.move).toEqual({ x: 0, y: 1 });
  await touch('touchMove', { ...thumb, x: thumb.x - 100 });
  expect((await last())!.move).toEqual({ x: -1, y: 0 });
  await touch('touchEnd', { ...thumb, x: thumb.x - 100 });
  expect((await last())!.move).toEqual({ x: 0, y: 0 });
  await expect(page.locator('[data-ogm-touched]')).toHaveCount(0);

  /* The next touch is a fresh one. */
  await touch('touchStart', { ...thumb, id: 3 });
  expect((await last())!.move).toEqual({ x: 1, y: 0 });
  await touch('touchEnd', { ...thumb, id: 3 });
  expect((await last())!.move).toEqual({ x: 0, y: 0 });
});
