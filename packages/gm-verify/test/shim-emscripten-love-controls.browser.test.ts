import { expect, test } from 'vitest';

import { newPage, Player, presses, serveLoveGames, serverUrls, stage } from './love-controls-player.js';

serveLoveGames();

test('keeps the host controls up and the key down while a finger holds a button', async () => {
  const player = await Player.open('button', true);
  try {
    const finger = await player.center('[data-action="jump"]', 1);
    await player.touches('touchStart', [finger]);
    await player.sees('held|0,space');
    await player.page.waitForTimeout(500);
    expect(await player.page.locator('[data-action="jump"]').isVisible()).toBe(true);
    expect(await player.log()).not.toContain('release|space');
    await player.touches('touchEnd', []);
    await player.sees('release|space');
    expect((await player.log()).filter((line) => line === 'press|space')).toHaveLength(1);
  } finally {
    await player.page.close();
  }
});

test('puts a touch under the finger when the canvas keeps clear of safe areas', async () => {
  const player = await Player.open('pointer', true, { top: 0, right: 47, bottom: 21, left: 47 });
  try {
    const canvas = await player.on(0, 0, 0);
    expect(canvas.x).toBeGreaterThanOrEqual(47);
    const finger = await player.on(20, 160, 1);
    await player.touches('touchStart', [finger]);
    await player.touches('touchEnd', []);
    await player.sees('touch|start|20|160');
  } finally {
    await player.page.close();
  }
});

test('drives the arrow keys from the host stick and Escape from its Back button, once per press', async () => {
  const player = await Player.open('stick', true);
  try {
    const rest = await player.center('[data-ogm-stick-zone="move"]', 1);
    await player.touches('touchStart', [rest]);
    await player.touches('touchMove', [{ ...rest, x: rest.x + 60 }]);
    await player.sees('held|0,right');
    await player.touches('touchMove', [{ ...rest, x: rest.x + 45, y: rest.y - 45 }]);
    await player.sees('held|0,up,right');
    await player.touches('touchEnd', []);
    await player.sees('release|up');
    await player.sees('release|right');
    await player.touches('touchStart', [await player.center('[data-action="back"]', 2)]);
    await player.touches('touchEnd', []);
    await player.sees('release|escape');
    expect(presses(await player.log())).toEqual(['press|right', 'press|up', 'press|escape']);
    /* A tap by the drawn stick is the controls'. Farther off, one that does not steer is the game's. */
    for (const x of [20, 80]) {
      await player.touches('touchStart', [await player.on(x, 160, 3)]);
      await player.touches('touchEnd', []);
    }
    await expect.poll(async () => `${(await player.log()).filter((l) => /start/.test(l))}`).toBe('touch|start|80|160');
    expect(await player.host()).toMatchObject({ pauses: 0, errors: [] });
  } finally {
    await player.page.close();
  }
});

test('passes touches on the game beside a held stick, and lets go of them all when the host pauses', async () => {
  const player = await Player.open('stick', true);
  try {
    const rest = await player.center('[data-ogm-stick-zone="move"]', 1);
    const stick = { ...rest, x: rest.x + 60 };
    await player.touches('touchStart', [rest]);
    await player.touches('touchMove', [stick]);
    await player.sees('held|0,right');
    const first = await player.on(200, 60, 2);
    await player.touches('touchStart', [stick, first]);
    await player.touches('touchStart', [stick, first, await player.on(240, 90, 3)]);
    await player.sees('held|2,right');
    await player.touches('touchMove', [stick, await player.on(180, 50, 2), await player.on(260, 100, 3)]);
    await player.sees('touch|move|260|100');
    const played = await player.log();
    expect(played).toEqual(expect.arrayContaining(['touch|start|200|60', 'touch|start|240|90', 'touch|move|180|50']));
    expect(played).not.toContain('release|right');

    /* The game cannot see the fingers lift during the pause, so nothing may still be held when it goes on. */
    await player.clear();
    await player.page.evaluate(() => window.loveHost.pause());
    await player.touches('touchEnd', []);
    await player.resume();
    await player.sees('held|0');
    await player.page.waitForTimeout(500);
    const resumed = await player.log();
    expect(resumed.filter((line) => line.startsWith('touch|end'))).toHaveLength(2);
    expect(resumed.filter((line) => !line.startsWith('touch|end')).sort()).toEqual(['held|0', 'release|right']);
  } finally {
    await player.page.close();
  }
});

test('types on a physical keyboard without pressing bound keys, and keeps Escape for the host pause', async () => {
  const player = await Player.open('stick', false);
  const { keyboard } = player.page;
  try {
    await player.game.locator('canvas').click();
    await player.sees('mouse');
    await keyboard.press('KeyM');
    await player.sees('release|escape');
    await keyboard.press('Escape');
    await expect.poll(async () => (await player.host()).pauses).toBe(1);
    await player.resume();

    /* The fixture asks for text on Space and stops on Return. */
    await keyboard.press('Space');
    await player.sees('release|space');
    expect(presses(await player.log())).toEqual(['press|escape', 'press|space']);
    await player.clear();
    await keyboard.type('mM 7p');
    await keyboard.press('Control+KeyM');
    await keyboard.press('Backspace');
    await keyboard.press('Escape');
    await expect.poll(async () => (await player.host()).pauses).toBe(2);
    await player.resume();
    await keyboard.press('Enter');
    await player.sees('release|return');
    expect(await player.log()).toEqual([
      ...['text|m', 'text|M', 'text| ', 'text|7', 'text|p'],
      ...['press|backspace', 'release|backspace', 'press|return', 'release|return'],
    ]);
    /* The same letter is the player's pause key again. */
    await keyboard.press('KeyP');
    await expect.poll(async () => (await player.host()).pauses).toBe(3);
    await player.resume();

    /* A key held over the pause is let go, and counts again once it was really released. */
    await player.clear();
    await keyboard.down('ArrowRight');
    await player.sees('held|0,right');
    await player.page.evaluate(() => window.loveHost.pause());
    await player.resume();
    await player.sees('held|0');
    await keyboard.up('ArrowRight');
    await keyboard.press('ArrowRight');
    await expect.poll(async () => presses(await player.log())).toEqual(['press|right', 'press|right']);
    expect(await player.host()).toMatchObject({ pauses: 3, rawKeys: [], errors: [] });
  } finally {
    await player.page.close();
  }
});

/** Reports the game's log and any sound that leaves it to the console, and gives the host page a controller. */
function report() {
  addEventListener('ogm-love-message', (event) => console.log((event as CustomEvent<string>).detail));
  const connect = AudioNode.prototype.connect as (this: AudioNode, to: AudioNode) => AudioNode;
  AudioNode.prototype.connect = function (this: AudioNode, to: AudioNode, ...rest: never[]) {
    if (to instanceof AudioDestinationNode) {
      const meter = new AnalyserNode(this.context);
      const wave = new Float32Array(meter.fftSize);
      connect.call(this, meter);
      setInterval(() => {
        meter.getFloatTimeDomainData(wave);
        if (wave.some((value) => Math.abs(value) > 0.01)) console.log('heard');
      }, 100);
    }
    return connect.call(this, to, ...rest);
  } as typeof connect;
  if (window !== top) return;
  const button = { pressed: false, touched: false, value: 0 };
  const buttons = Array.from({ length: 17 }, () => ({ ...button }));
  const pad = { id: 'Pad', index: 0, connected: true, mapping: 'standard', timestamp: 0, axes: [0, 0, 0, 0], buttons };
  Object.defineProperty(navigator, 'getGamepads', { value: () => [pad] });
  addEventListener('load', () => dispatchEvent(Object.assign(new Event('gamepadconnected'), { gamepad: pad })));
  Object.assign(window, {
    pressBack(down: boolean) {
      buttons[1] = { pressed: down, touched: down, value: Number(down) };
      pad.timestamp++;
    },
  });
}

/**
 * Opens the game on another site than the page, as the games host is. Playwright's `evaluate` counts as a gesture in
 * the frame it runs in, so these runs read the console and reach the page through CDP, which does not.
 */
async function listen(tapped: boolean) {
  await stage('stick');
  const page = await newPage({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
  const lines: string[] = [];
  page.on('console', (message) => lines.push(message.text().replace('ogm-url:fixture:', '')));
  await page.addInitScript(report);
  const cdp = await page.context().newCDPSession(page);
  const read = async (expression: string) =>
    (await cdp.send('Runtime.evaluate', { expression, returnByValue: true })).result.value as never;
  /* A finger rests before it lifts. The browser counts a page's first touch only when it does. */
  const tap = async ([x, y]: [number, number], pull = 0) => {
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', touchPoints: Point[]) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
    await touch('touchStart', [{ id: 1, x, y }]);
    if (pull) await touch('touchMove', [{ id: 1, x: x + pull, y }]);
    await page.waitForTimeout(300);
    await touch('touchEnd', []);
  };
  const control = (selector: string): Promise<[number, number]> =>
    read(`(({ x, y }) => [x + 20, y + 20])(document.querySelector('${selector}').getBoundingClientRect())`);
  const { host, games: gamesUrl } = serverUrls();
  const games = gamesUrl.replace('127.0.0.1', 'localhost');
  await page.goto(`${host}?${new URLSearchParams({ games, fixture: 'stick', ...(tapped && { tap: '' }) })}`);
  if (tapped) await tap([422, 60]);
  await expect.poll(() => lines, { timeout: 30_000 }).toContain('ready');
  await page.waitForTimeout(1000);
  expect(lines).not.toContain('heard');
  const press = {
    button: async () => tap(await control('[data-action="back"]')),
    touch: () => tap([422, 60]),
    stick: async () => tap(await control('[data-stick="move"]'), 50),
    async controller() {
      await read('pressBack(true)');
      await page.waitForTimeout(100);
      await read('pressBack(false)');
    },
  };
  return { page, lines, press };
}

test.each([
  { route: 'button', tapped: false },
  { route: 'touch', tapped: false },
  { route: 'stick', tapped: false },
  { route: 'controller', tapped: true },
] as const)('starts the sound on a host $route (page tapped before: $tapped)', async ({ route, tapped }) => {
  const { page, lines, press } = await listen(tapped);
  try {
    await press[route]();
    await expect.poll(() => lines, { timeout: 10_000 }).toContain('heard');
  } finally {
    await page.close();
  }
});

test('leaves the sound off when the player has never tapped the page, whatever the host passes on', async () => {
  const { page, lines, press } = await listen(false);
  try {
    await press.controller();
    await expect.poll(() => lines, { timeout: 10_000 }).toContain('release|escape');
    await page.waitForTimeout(1000);
    expect(lines).not.toContain('heard');
  } finally {
    await page.close();
  }
});

test('passes the tap of a second finger on the area of a steering stick to the game', async () => {
  const player = await Player.open('stick', true);
  try {
    const first = await player.on(30, 110, 1);
    const stick = { ...first, x: first.x + 60 };
    await player.touches('touchStart', [first]);
    await player.touches('touchMove', [stick]);
    await player.sees('held|0,right');
    const other = await player.on(110, 170, 2);
    await player.touches('touchStart', [stick, other]);
    /* This lifts the second finger alone. */
    await player.touches('touchEnd', [other]);
    await player.sees('touch|start|110|170');
    await player.sees('touch|end|110|170');
    expect(await player.log()).not.toContain('release|right');
  } finally {
    await player.page.close();
  }
});
