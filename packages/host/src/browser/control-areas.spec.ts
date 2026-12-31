import { expect, test, type Page } from '@playwright/test';

/* A thumb that misses a button still presses the nearest one, and never moves the player of a game that takes touches. */
test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

const screens = { portrait: { width: 390, height: 844 }, landscape: { width: 844, height: 390 } };
const actions = { move: 'stick', jump: 'button', use: 'button', run: 'button', attack: 'button' };
const buttons = ['jump', 'use', 'run', 'attack'].map((action) => ({
  action,
  icon: action,
  label: action,
  behavior: 'hold',
}));
const diamond = {
  actions,
  controls: {
    gameplay: { layout: 'stick', stick: 'move', touchEvents: true, buttonLayout: 'diamond', buttons },
  },
};
/* The same diamond in a game that takes no touches of its own. */
const ourControlsOnly = {
  actions,
  controls: { gameplay: { layout: 'stick', stick: 'move', buttonLayout: 'diamond', buttons } },
};
/* Blobs: two buttons at each side, and a board that reads its own touches right above them. */
const pairs = { actions, touchGroups: { left: ['jump', 'use'], right: ['run', 'attack'] } };

async function open(page: Page, screen: { width: number; height: number }, inputs: object) {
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
  await page.evaluate((declared) => {
    const overlay = window.__host.frame.overlay;
    overlay.setInputs(declared as Parameters<typeof overlay.setInputs>[0], 'stick');
    overlay.setLayout('gameplay');
    overlay.noteTouchInput();
  }, inputs);
  /* One finger's path, and after each point the buttons it holds. `game` says whether the game got the touch. */
  const finger = (path: [x: number, y: number][], id = 9, lift = true) =>
    page.evaluate(
      ([path, id, lift]) => {
        const overlay = window.__host.frame.overlay as unknown as {
          touches: { take(): unknown[] };
          actions: Record<string, unknown>;
        };
        overlay.touches.take();
        const [x, y] = path[0]!;
        let target = document.elementFromPoint(x, y)!;
        const game = target.matches('iframe, [data-ogm-touch-surface]');
        const held = path.map(([x, y], index) => {
          const init = { pointerId: id, pointerType: 'touch', clientX: x, clientY: y, bubbles: true };
          target.dispatchEvent(new PointerEvent(index ? 'pointermove' : 'pointerdown', init));
          const now = Object.keys(overlay.actions).filter((action) => overlay.actions[action] === true);
          /* A synthetic finger is not captured, so send the rest where the browser would: to the button it holds. */
          target = document.querySelector(`[data-action="${now.at(-1)}"]`) ?? target;
          return now.join('+');
        });
        const got = overlay.touches.take().length > 0;
        if (lift)
          target.dispatchEvent(new PointerEvent('pointerup', { pointerId: id, pointerType: 'touch', bubbles: true }));
        overlay.touches.take();
        return { game, got, held };
      },
      [path, id, lift] as const,
    );
  const centre = async (action: string) => {
    const box = (await page.locator(`[data-action="${action}"]`).boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + box.height / 2, r: box.width / 2 };
  };
  return { finger, centre };
}

for (const [name, screen] of Object.entries(screens)) {
  test(`a game that takes touches gets every touch beyond a button's narrow rim, ${name}`, async ({ page }) => {
    const { finger, centre } = await open(page, screen, diamond);
    const [top, left] = await Promise.all(['jump', 'use'].map(centre));
    const press = async (x: number, y: number) => {
      const { got, held } = await finger([[x, y]]);
      expect(got).toBe(false);
      return held[0];
    };
    /* Just inside each gap, towards one button, then 8px outside one. */
    expect(await press(top!.x + 20, top!.y + 24)).toBe('jump');
    expect(await press(left!.x + 24, left!.y + 20)).toBe('use');
    expect(await press(top!.x, top!.y - top!.r - 8)).toBe('jump');
    expect(await press(left!.x - left!.r - 8, left!.y)).toBe('use');
    /* 30px off, the game's own buttons may lie: the touch is the game's. */
    /* Upright, left of the diamond lies the floating stick's zone instead. */
    if (name === 'landscape')
      expect(await finger([[left!.x - left!.r - 30, left!.y]])).toEqual({ game: true, got: true, held: [''] });
    expect(await finger([[top!.x, top!.y - top!.r - 30]])).toEqual({ game: true, got: true, held: [''] });
    /* A finger that came down on a button keeps it when it slides far off. */
    expect(
      (
        await finger([
          [top!.x, top!.y],
          [top!.x - 80, top!.y - 80],
        ])
      ).held,
    ).toEqual(['jump', 'jump']);
    expect(await finger([[screen.width / 2 + 20, screen.height / 4]])).toEqual({ game: true, got: true, held: [''] });
  });

  test(`with our controls alone, a miss around the diamond presses the nearest button, ${name}`, async ({ page }) => {
    const { finger, centre } = await open(page, screen, ourControlsOnly);
    const [top, left, right, bottom] = await Promise.all(['jump', 'use', 'run', 'attack'].map(centre));
    const press = async (x: number, y: number) => (await finger([[x, y]])).held[0];
    expect(await press(top!.x + 20, top!.y + 24)).toBe('jump');
    expect(await press(left!.x + 24, left!.y + 20)).toBe('use');
    if (name === 'portrait') expect(await press(left!.x - left!.r - 10, left!.y)).toBe('use');
    expect(await press(right!.x + right!.r + 15, right!.y)).toBe('run');
    expect(await press(bottom!.x, bottom!.y + bottom!.r + 15)).toBe('attack');
    /* The screen's edge from the diamond's top to the corner. */
    for (let y = top!.y; y < screen.height; y += 16) expect(await press(screen.width - 2, y)).not.toBe('');
  });

  test(`a pair of buttons has no gap, takes a slide and leaves the board alone, ${name}`, async ({ page }) => {
    const { finger, centre } = await open(page, screen, pairs);
    const [a, b, c, d] = await Promise.all(['jump', 'use', 'run', 'attack'].map(centre));
    const middle = (a!.x + b!.x) / 2;
    const first = async (x: number, y: number) => (await finger([[x, y]])).held[0];
    expect(await first(1, a!.y)).toBe('jump');
    expect(await first(a!.x, screen.height - 2)).toBe('jump');
    expect(await first(middle - 2, a!.y)).toBe('jump');
    expect(await first(middle + 2, a!.y)).toBe('use');
    expect(await first(screen.width - 2, d!.y)).toBe('attack');
    if (name === 'portrait') expect(await first(b!.x + b!.r + 20, b!.y)).toBe('use');
    /* The board starts 8px above the buttons. */
    expect((await finger([[a!.x, a!.y - a!.r - 9]])).game).toBe(true);
    /* Left to right and back on one touch; resting between them does not flicker, and a drift off keeps the button. */
    const { held } = await finger([
      [a!.x, a!.y],
      [middle + 2, a!.y],
      [b!.x, b!.y],
      [middle - 2, b!.y],
      [a!.x, a!.y],
      [a!.x + 30, a!.y - 120],
    ]);
    expect(held).toEqual(['jump', 'jump', 'use', 'use', 'jump', 'jump']);
    /* The other thumb at the same time. */
    await finger([[a!.x, a!.y]], 1, false);
    expect((await finger([[c!.x, c!.y - c!.r - 5]], 2)).held).toEqual(['jump+run']);
  });
}

test('a tap between the two pairs of a narrow phone presses the nearest button of either side', async ({ page }) => {
  const { finger, centre } = await open(page, screens.portrait, pairs);
  const [left, right] = [await centre('use'), await centre('run')];
  const middle = (left.x + right.x) / 2;
  for (const [x, action] of [
    [middle - 4, 'use'],
    [middle + 4, 'run'],
  ] as const)
    expect(await finger([[x, left.y]]), action).toEqual({ game: false, got: false, held: [action] });
});

test('counts every quick tap beside a button, at touch down', async ({ page }) => {
  const { finger, centre } = await open(page, screens.portrait, pairs);
  const button = await centre('jump');
  const frames = await page.evaluateHandle(() => {
    const seen: boolean[] = [];
    const { bridge } = window.__host.frame;
    const send = bridge.send.bind(bridge);
    bridge.send = ((type: string, payload: { actions?: Record<string, unknown> }) => {
      if (type === 'input.frame' && seen.at(-1) !== !!payload.actions?.jump) seen.push(!!payload.actions?.jump);
      return send(type as never, payload as never);
    }) as typeof bridge.send;
    return seen;
  });
  for (let tap = 0; tap < 8; tap++) expect((await finger([[2, button.y]])).held).toEqual(['jump']);
  expect((await frames.jsonValue()).filter(Boolean)).toHaveLength(8);
});

/* An iPhone can send the lift to the element that the finger came down on, or lose it (the arrow then held for good). */
test('a button lets go when the lift goes elsewhere or is lost', async ({ page }) => {
  const { centre } = await open(page, screens.portrait, pairs);
  const [a, b] = await Promise.all(['jump', 'use'].map(centre));
  const result = await page.evaluate(
    async ([a, b]) => {
      const { overlay } = window.__host.frame as unknown as {
        overlay: { actions: Record<string, unknown>; refreshVisibility(): void };
      };
      const at = (x: number, y: number) => document.elementFromPoint(x, y)!;
      const send = (type: string, target: Element, x: number, y: number, pointerId = 9) =>
        target.dispatchEvent(
          new PointerEvent(type, { pointerId, pointerType: 'touch', clientX: x, clientY: y, bubbles: true }),
        );
      const held = () =>
        Object.keys(overlay.actions)
          .filter((action) => overlay.actions[action] === true)
          .join('+');
      const seen: string[] = [];
      /* Down beside the button, up on that same place. */
      const area = at(a.x, a.y + a.r + 8);
      send('pointerdown', area, a.x, a.y + a.r + 8);
      seen.push(held());
      send('pointerup', area, a.x, a.y + a.r + 8);
      seen.push(held());
      /* A slide to the neighbour, then up on the first button. */
      const first = at(a.x, a.y);
      send('pointerdown', first, a.x, a.y);
      send('pointermove', first, b.x, b.y);
      seen.push(held());
      send('pointerup', first, b.x, b.y);
      seen.push(held());
      /* The areas stay while a finger is down, and the lift is lost: no finger is left on the screen. */
      send('pointerdown', area, a.x, a.y + a.r + 8);
      overlay.refreshVisibility();
      seen.push(`${held()} ${area.isConnected}`);
      document.dispatchEvent(new TouchEvent('touchend', { touches: [], bubbles: true }));
      await new Promise((done) => setTimeout(done, 20));
      seen.push(held());
      const again = at(b.x, b.y);
      send('pointerdown', again, b.x, b.y);
      seen.push(held());
      send('pointerup', again, b.x, b.y);
      return seen;
    },
    [a!, b!] as const,
  );
  expect(result).toEqual(['jump', '', 'use', '', 'jump true', '', 'use']);
});

test('two thumbs that press, slide and lift in any order leave nothing held', async ({ page }) => {
  const { centre } = await open(page, screens.portrait, pairs);
  const [a, b, c, d] = await Promise.all(['jump', 'use', 'run', 'attack'].map(centre));
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', ...points: { id: number; x: number; y: number }[]) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  const held = () =>
    page.evaluate(() => {
      const { actions } = window.__host.frame.overlay as unknown as { actions: Record<string, unknown> };
      return Object.keys(actions)
        .filter((action) => actions[action] === true)
        .sort();
    });
  const [left, right] = [
    { id: 1, x: a!.x, y: a!.y + a!.r + 6 },
    { id: 2, x: d!.x, y: d!.y + d!.r + 6 },
  ];
  for (let round = 0; round < 10; round += 1) {
    await touch('touchStart', left);
    await touch('touchStart', left, right);
    expect(await held()).toEqual(['attack', 'jump']);
    const [slidLeft, slidRight] = [
      { ...left, x: b!.x },
      { ...right, x: c!.x },
    ];
    await touch('touchMove', slidLeft, slidRight);
    expect(await held()).toEqual(['run', 'use']);
    await touch('touchEnd', round % 2 ? slidLeft : slidRight);
    expect(await held()).toEqual([round % 2 ? 'run' : 'use']);
    await touch('touchEnd');
    expect(await held()).toEqual([]);
  }
});

test('a held button lets go off the screen, in the background, on a turn and behind the menu', async ({ page }) => {
  const { centre } = await open(page, screens.portrait, pairs);
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', ...points: { x: number; y: number }[]) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map((point) => ({ id: 1, ...point })) });
  const held = () =>
    page.evaluate(() => {
      const { actions } = window.__host.frame.overlay as unknown as { actions: Record<string, unknown> };
      return Object.keys(actions).filter((action) => actions[action] === true);
    });
  const press = async () => {
    const { x, y, r } = await centre('jump');
    await touch('touchStart', { x, y: y + r + 5 });
    expect(await held()).toEqual(['jump']);
  };
  const cases: Record<string, () => Promise<unknown>> = {
    offScreen: () => touch('touchMove', { x: -20, y: 900 }),
    background: () =>
      page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
        document.dispatchEvent(new Event('visibilitychange'));
        Reflect.deleteProperty(document, 'hidden');
      }),
    turn: () => page.setViewportSize(screens.landscape),
    menu: () =>
      page.evaluate(() => {
        window.__host.frame.overlay.setEnabled(false);
        window.__host.frame.overlay.setEnabled(true);
      }),
  };
  for (const [name, happen] of Object.entries(cases)) {
    await press();
    await happen();
    if (name === 'background' || name === 'menu') expect(await held(), name).toEqual([]);
    await touch('touchEnd');
    expect(await held(), name).toEqual([]);
    /* And the button still works. */
    await press();
    await touch('touchEnd');
    expect(await held(), name).toEqual([]);
  }
});

for (const layout of ['stick', 'dpad'] as const)
  test(`a ${layout} lets go when its finger's lift is lost, and the next finger steers`, async ({ page }) => {
    const { controls } = diamond;
    await open(page, screens.portrait, {
      actions,
      controls: { gameplay: { ...controls.gameplay, ...(layout === 'dpad' ? { layout: 'dpad' } : {}) } },
    });
    const box = (await page.locator('[data-stick="move"]').boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    /* Pointer events as the browser sends them, with the number of fingers on the screen in the touch event after them. */
    const send = (type: string, id: number, dx: number, fingers?: number) =>
      page.evaluate(
        async ([type, id, x, y, dx, fingers]) => {
          const at = document.elementFromPoint(x, y)!;
          const init = { pointerId: id, pointerType: 'touch', clientX: x + dx, clientY: y, bubbles: true };
          if (type) at.dispatchEvent(new PointerEvent(type, init));
          if (fingers !== undefined) {
            const event = new Event('touchstart', { bubbles: true });
            Object.defineProperty(event, 'touches', { value: { length: fingers } });
            at.dispatchEvent(event);
          }
          await new Promise((done) => setTimeout(done, 5));
          const { actions } = window.__host.frame.overlay as unknown as { actions: { move?: { x: number } } };
          return Math.sign(actions.move?.x ?? 0);
        },
        [type, id, x, y, dx, fingers] as const,
      );
    const hold = async (id: number) => {
      await send('pointerdown', id, 30, 1);
      return send('pointermove', id, 60);
    };
    expect(await hold(1)).toBe(1);
    /* Its lift never arrives. The next finger takes the control over and steers the other way. */
    await send('pointerdown', 2, 0, 1);
    expect(await send('pointermove', 2, -40)).toBe(-1);
    expect(await send('pointerup', 2, -40, 0)).toBe(0);
    /* Nor does this one's, and the last finger leaves the screen elsewhere. */
    expect(await hold(3)).toBe(1);
    expect(await send('', 3, 0, 0)).toBe(0);
    /* A call or another app. */
    expect(await hold(4)).toBe(1);
    const away = await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      document.dispatchEvent(new Event('visibilitychange'));
      Reflect.deleteProperty(document, 'hidden');
      return (window.__host.frame.overlay as unknown as { actions: { move: { x: number } } }).actions.move.x;
    });
    expect(away).toBe(0);
    expect(await hold(5)).toBe(1);
    expect(await send('pointerup', 5, 60, 0)).toBe(0);
  });
