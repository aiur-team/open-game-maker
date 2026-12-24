import { expect, test, type Page } from '@playwright/test';

/* The D-pad on a phone: one fixed touch area, eight directions, no dead zone. Engine-neutral pointer events. */
test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

const D = Math.SQRT1_2;
const DIRECTIONS = [
  [1, 0],
  [D, D],
  [0, 1],
  [-D, D],
  [-1, 0],
  [-D, -D],
  [0, -1],
  [D, -D],
] as const;

async function open(page: Page, screen: { width: number; height: number }) {
  await page.route('**/*', (route) =>
    new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort(),
  );
  await page.setViewportSize(screen);
  await page.goto('/');
  await page.addStyleTag({ content: '* { box-sizing: border-box; }' });
  await page.evaluate(() => {
    const meta = document.createElement('meta');
    meta.name = 'viewport';
    meta.content = 'width=device-width, initial-scale=1, viewport-fit=cover';
    document.head.append(meta);
  });
  await expect.poll(() => page.evaluate(() => window.__host.ready.length)).toBe(1);
  await page.evaluate(() => {
    const overlay = window.__host.frame.overlay;
    overlay.setOnScreenControls('show');
    overlay.setInputs(
      {
        actions: { move: 'stick', jump: 'button', use: 'button', run: 'button', attack: 'button' },
        controls: {
          gameplay: {
            layout: 'dpad',
            stick: 'move',
            buttonLayout: 'diamond',
            buttons: (['jump', 'use', 'run', 'attack'] as const).map((action) => ({
              action,
              icon: action,
              label: action,
              behavior: 'hold' as const,
            })),
          },
        },
      },
      'stick',
    );
    overlay.setLayout('gameplay');
  });
  const pad = page.locator('[data-dpad]');
  await expect(pad).toBeVisible();
  const box = (await pad.boundingBox())!;
  const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  /* A finger lands on whatever is drawn there; its later events go to the element that captured it, the pad. */
  const finger = (type: string, x: number, y: number, id = 1) =>
    page.evaluate(
      ([type, x, y, id]) => {
        const target = type === 'pointerdown' ? document.elementFromPoint(x, y) : document.querySelector('[data-dpad]');
        target!.dispatchEvent(
          new PointerEvent(type, { pointerId: id, pointerType: 'touch', clientX: x, clientY: y, bubbles: true }),
        );
      },
      [type, x, y, id] as const,
    );
  const actions = () =>
    page.evaluate(
      () => (window.__host.frame.overlay as unknown as { actions: Record<string, unknown> }).actions,
    ) as Promise<{ move?: { x: number; y: number }; jump?: boolean }>;
  const lit = () => page.locator('[data-dpad] [data-pressed]').count();
  return { pad, box, centre, finger, actions, lit };
}

for (const [name, screen] of Object.entries({
  portrait: { width: 390, height: 844 },
  landscape: { width: 844, height: 390 },
})) {
  test(`eight directions from a touch anywhere on the pad, ${name}`, async ({ page }, info) => {
    const { pad, box, centre, finger, actions, lit } = await open(page, screen);
    await page.screenshot({ path: info.outputPath(`idle-${name}.png`) });
    /* On the arms, near the centre, and past the drawing's edge. */
    for (const radius of [10, 55, 88])
      for (const [x, y] of DIRECTIONS) {
        await finger('pointerdown', centre.x + x * radius, centre.y + y * radius);
        const { move } = await actions();
        expect(move!.x).toBeCloseTo(x);
        expect(move!.y).toBeCloseTo(y);
        expect(await lit()).toBe(x && y ? 2 : 1);
        expect(await pad.boundingBox()).toEqual(box);
        await finger('pointerup', centre.x + x * radius, centre.y + y * radius);
        expect((await actions()).move).toEqual({ x: 0, y: 0 });
      }
  });

  test(`a full circle never drops the input, with a button held, ${name}`, async ({ page }) => {
    const { centre, finger, actions } = await open(page, screen);
    await finger('pointerdown', centre.x + 55, centre.y);
    const jump = (await page.locator('[data-action="jump"]').boundingBox())!;
    await finger('pointerdown', jump.x + jump.width / 2, jump.y + jump.height / 2, 2);
    const seen: string[] = [];
    for (let degrees = 0; degrees <= 360; degrees += 5) {
      const angle = (degrees * Math.PI) / 180;
      await finger('pointermove', centre.x + Math.cos(angle) * 55, centre.y + Math.sin(angle) * 55);
      const { move, jump: held } = await actions();
      expect(Math.hypot(move!.x, move!.y)).toBeCloseTo(1);
      expect(held).toBe(true);
      const now = `${Math.sign(move!.x)},${Math.sign(move!.y)}`;
      if (seen.at(-1) !== now) seen.push(now);
    }
    /* Each direction once, in order, and back to the first. */
    expect(seen).toEqual(['1,0', '1,1', '0,1', '-1,1', '-1,0', '-1,-1', '0,-1', '1,-1', '1,0']);
  });

  test(`a touch in the old stick zone, off the pad, reaches the game, ${name}`, async ({ page }) => {
    const { box, pad } = await open(page, screen);
    const owner = await page.evaluate(
      ([x, y]) => !!document.elementFromPoint(x, y)?.closest('[data-dpad], [data-ogm-stick-zone]'),
      [box.x + box.width / 2, box.y - 60] as const,
    );
    expect(owner).toBe(false);
    expect(await pad.boundingBox()).toEqual(box);
  });
}
