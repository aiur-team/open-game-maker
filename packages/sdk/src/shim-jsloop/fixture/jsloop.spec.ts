import { writeFile } from 'node:fs/promises';
import { expect, test, type Frame, type Page } from '@playwright/test';

interface Stats {
  frames: number;
  intervals: number;
  timeouts: number;
  lastFrame: number;
  lastDelta: number;
  maxDelta: number;
  timeoutScheduledAt: number;
  timeoutFiredAt: number;
  keyDown: number;
  keyUp: number;
  turns: number;
  nativePauses: number;
  physicalPads: number;
  launches: number;
  audio?: AudioContext;
  activationAtLaunch?: boolean;
  restored?: Record<string, string | null>;
}
interface Settings {
  volume: number;
  mute: boolean;
  textScale: number;
  reduceMotion: boolean;
}
interface Host {
  messages: Array<{ t: string; payload: { code?: string; down?: boolean; startupHold?: boolean } }>;
  settings: Settings;
  frameOrigin: string;
  csp: string[];
  measure?(): number;
  restore(entries: Record<string, string>, namespace?: string): Promise<unknown>;
  capture(): Promise<Record<string, string>>;
  send(type: string, payload?: Record<string, unknown>): void;
}

declare global {
  interface Window {
    __signalDrift: Stats | undefined;
    __signalHost: Host;
    __signalWorker: { received: number[]; send(id: number): void };
    __signalWorkerProbe: { messages: number; terminated: number };
  }
}

async function start(
  page: Page,
  options: { mirrored?: boolean; saved?: Record<string, string>; worker?: boolean } = {},
) {
  const { mirrored, saved, worker } = options;
  const pageErrors: Error[] = [];
  const external: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error));
  await page.route('**/*', (route) => {
    if (new URL(route.request().url()).hostname === '127.0.0.1') return route.continue();
    external.push(route.request().url());
    return route.abort();
  });
  await page.goto(worker ? '/?worker=1' : mirrored ? '/?mirror=1' : saved ? '/?save=1' : '/');
  await expect.poll(() => page.evaluate(() => window.__signalHost?.frameOrigin)).toBe('null');
  const frame = page
    .frames()
    .find((frame) =>
      ['/draft/index.html', '/stored/index.html', '/worker/index.html'].includes(new URL(frame.url()).pathname),
    );
  if (!frame) throw new Error('No staged game iframe');
  await expect
    .poll(() => page.evaluate(() => window.__signalHost.messages.find(({ t }) => t === 'ready')?.payload.startupHold))
    .toBe(true);
  expect(await page.evaluate(() => window.__signalHost.messages.some(({ t }) => t === 'load.frame'))).toBe(false);
  if (!mirrored) expect(await frame.evaluate(() => window.__signalDrift?.frames ?? 0)).toBe(0);
  if (saved) {
    // Wait for the game's binary acknowledgement before releasing the real SDK startup hold.
    if (Object.keys(saved).length > 0) {
      await expect(
        page.evaluate((entries) => window.__signalHost.restore(entries, 'other-game'), saved),
      ).rejects.toThrow(/compatibility|restore/i);
      expect(await frame.evaluate(() => window.__signalDrift)).toBeUndefined();
    }
    await page.evaluate((entries) => window.__signalHost.restore(entries), saved);
    expect(await frame.evaluate(() => window.__signalDrift)).toBeUndefined();
  }
  await send(page, 'lifecycle.resume');
  await expect
    .poll(() => page.evaluate(() => window.__signalHost.messages.filter(({ t }) => t === 'load.frame').length))
    .toBe(1);
  return { frame, pageErrors, external };
}

const send = (page: Page, type: string, payload?: Record<string, unknown>) =>
  page.evaluate(({ type, payload }) => window.__signalHost.send(type, payload), { type, payload });

const stats = (frame: Frame) =>
  frame.evaluate(() => {
    const stats = { ...window.__signalDrift! };
    delete stats.audio;
    return stats;
  });

async function fit(frame: Frame, viewportWidth: number, viewportHeight: number) {
  const width = Math.min(viewportWidth, (viewportHeight * 16) / 9);
  const height = (width * 9) / 16;
  await expect
    .poll(async () => {
      return frame.evaluate(() =>
        ['game', 'hud'].map((id) => {
          const { x, y, width, height } = document.getElementById(id)!.getBoundingClientRect();
          return [x, y, width, height].map(Math.round);
        }),
      );
    })
    .toEqual(
      Array(2).fill([(viewportWidth - width) / 2, (viewportHeight - height) / 2, width, height].map(Math.round)),
    );
  await frame.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );
}

function audio(frame: Frame) {
  return frame.evaluate(() => {
    const context = window.__signalDrift?.audio;
    const bridge = Reflect.get(window, Symbol.for('gm.sdk.shim-jsloop.v1'));
    return context && { state: context.state, gain: bridge.audio.destination(context).gain.value };
  });
}

test('a staged opaque draft freezes its independent loop for five seconds and fits both canvases', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { frame, pageErrors, external } = await start(page);
  await fit(frame, 390, 844);
  await frame.locator('#game').click();
  await send(page, 'lifecycle.pause');
  await expect.poll(() => frame.evaluate(() => Reflect.get(window, '__gmPaused'))).toBe(true);
  const paused = await stats(frame);
  expect(paused.launches).toBe(1);
  expect(paused.timeouts).toBe(0);
  const wall = await page.evaluate(() => Date.now());
  await page.waitForTimeout(5_000);
  expect(await page.evaluate(() => Date.now())).toBeGreaterThanOrEqual(wall + 4_990);
  expect(await stats(frame)).toEqual(paused);
  await page.screenshot({ path: info.outputPath('signal-drift-portrait.png') });
  const pausedWallMs = (await page.evaluate(() => Date.now())) - wall;
  await send(page, 'lifecycle.resume');
  await expect.poll(async () => (await stats(frame)).timeouts).toBe(1);
  const resumed = await stats(frame);
  expect(resumed.timeoutFiredAt - resumed.timeoutScheduledAt).toBeGreaterThanOrEqual(200);
  expect(resumed.timeoutFiredAt - resumed.timeoutScheduledAt).toBeLessThan(1200);
  expect(resumed.lastFrame - paused.lastFrame).toBeLessThan(1500);
  expect(resumed.maxDelta).toBeLessThan(1500);
  await writeFile(
    info.outputPath('pause-counters.json'),
    `${JSON.stringify(
      {
        pausedWallMs,
        paused,
        resumed,
      },
      null,
      2,
    )}\n`,
  );
  await page.setViewportSize({ width: 844, height: 390 });
  await fit(frame, 844, 390);
  await page.screenshot({ path: info.outputPath('signal-drift-landscape.png') });
  expect(pageErrors).toEqual([]);
  expect(external).toEqual([]);
  expect(await page.evaluate(() => window.__signalHost.csp)).toEqual([]);
});

test('the live SDK bridge owns key edges and Escape, and real frame activation controls gain', async ({ page }) => {
  const { frame, pageErrors, external } = await start(page);
  expect(await audio(frame)).toBeUndefined();
  await frame.locator('#game').click();
  await expect.poll(() => audio(frame)).toMatchObject({ state: 'running', gain: expect.closeTo(0.35, 4) });
  const button = (left: boolean) => ({ playerIndex: 0, tick: 1, source: 'gamepad', actions: { left } });
  await send(page, 'input.frame', button(true));
  await expect.poll(async () => (await stats(frame)).keyDown).toBe(1);
  await send(page, 'input.frame', button(true));
  await send(page, 'input.frame', button(false));
  await expect.poll(async () => (await stats(frame)).keyUp).toBe(1);
  expect(await stats(frame)).toMatchObject({ keyDown: 1, keyUp: 1, turns: 1, physicalPads: 0 });
  await frame.locator('#game').focus();
  await page.keyboard.press('Escape');
  await expect.poll(() => frame.evaluate(() => Reflect.get(window, '__gmPaused'))).toBe(true);
  await expect.poll(() => audio(frame)).toEqual({ state: 'suspended', gain: 0 });
  const count = () => page.evaluate(() => window.__signalHost.messages.filter(({ t }) => t === 'host.pause').length);
  expect(await count()).toBe(1);
  expect((await stats(frame)).nativePauses).toBe(0);
  await page.evaluate(() => window.__signalHost.send('settings', { ...window.__signalHost.settings, mute: true }));
  await send(page, 'lifecycle.resume');
  await expect.poll(() => audio(frame)).toEqual({ state: 'running', gain: 0 });
  await page.evaluate(() => window.__signalHost.send('settings', { ...window.__signalHost.settings }));
  await expect.poll(() => audio(frame)).toMatchObject({ state: 'running', gain: expect.closeTo(0.35, 4) });
  const startInput = { playerIndex: 0, tick: 2, source: 'gamepad', actions: { pause: true } };
  await send(page, 'input.frame', startInput);
  await expect.poll(count).toBe(2);
  await send(page, 'input.frame', startInput);
  expect(await count()).toBe(2);
  expect((await stats(frame)).nativePauses).toBe(0);
  expect(pageErrors).toEqual([]);
  expect(external).toEqual([]);
  expect(await page.evaluate(() => window.__signalHost.csp)).toEqual([]);
});

test('keypad arrow aliases reach the staged game through the external shim', async ({ page }) => {
  const { frame, pageErrors, external } = await start(page);
  await frame.locator('#game').focus();
  await page.keyboard.down('Numpad4');
  await expect.poll(async () => (await stats(frame)).keyDown).toBe(1);
  await page.keyboard.up('Numpad4');
  await expect.poll(async () => (await stats(frame)).keyUp).toBe(1);
  expect(await stats(frame)).toMatchObject({ keyDown: 1, keyUp: 1, turns: 1 });
  expect(pageErrors).toEqual([]);
  expect(external).toEqual([]);
});

test('the injected production mirror opens gain after a host-only activation', async ({ page }) => {
  const { frame, pageErrors, external } = await start(page, { mirrored: true });
  await page.locator('#mirror-gesture').click();
  const meter = () => page.evaluate(() => window.__signalHost.measure?.() ?? 0);
  await expect.poll(meter).toBeGreaterThan(0.002);
  // Frame.evaluate itself grants Chromium user activation. Use the value captured by the engine before this probe.
  expect((await stats(frame)).activationAtLaunch).toBe(false);
  await expect.poll(() => audio(frame)).toMatchObject({ state: 'running', gain: expect.closeTo(0.35, 4) });
  await send(page, 'lifecycle.pause');
  await expect.poll(() => audio(frame)).toEqual({ state: 'suspended', gain: 0 });
  await expect.poll(meter).toBeLessThan(0.0001);
  expect(pageErrors).toEqual([]);
  expect(external).toEqual([]);
  expect(await page.evaluate(() => window.__signalHost.csp)).toEqual([]);
});

test('the scoped binary save reaches the original game before its first import', async ({ page }) => {
  const sample = { 'signal.setting': 'dark', 'signal.best': '7', 'signal.loadout': 'scout' };
  const { frame, pageErrors, external } = await start(page, { saved: sample });
  expect((await stats(frame)).restored).toEqual(sample);
  expect(await page.evaluate(() => window.__signalHost.capture())).toEqual(sample);
  await frame.locator('#game').click();
  const captured = await page.evaluate(() => window.__signalHost.capture());
  await expect(page.evaluate((seed) => window.__signalHost.restore(seed), sample)).rejects.toThrow(/restart|restore/i);
  expect(await page.evaluate(() => window.__signalHost.capture())).toEqual(captured);
  expect(captured).toEqual(Object.fromEntries(Object.keys(sample).map((key) => [key, `launched:${key}`])));
  const another = await page.context().newPage();
  try {
    const isolated = await start(another, { saved: {} });
    expect((await stats(isolated.frame)).restored).toEqual(
      Object.fromEntries(Object.keys(sample).map((key) => [key, null])),
    );
  } finally {
    await another.close();
  }
  expect(pageErrors).toEqual([]);
  expect(external).toEqual([]);
  expect(await page.evaluate(() => window.__signalHost.csp)).toEqual([]);
});

test('the opaque draft defers real Worker results in order until host resume and terminates on disposal', async ({
  page,
}) => {
  const { frame, pageErrors, external } = await start(page, { worker: true });
  const snapshot = () =>
    frame.evaluate(() => ({ ...window.__signalWorkerProbe, received: window.__signalWorker.received }));
  await frame.evaluate(async () => {
    const url = URL.createObjectURL(new Blob(['self.onmessage = () => self.postMessage(1)']));
    const sdkWorker = new Worker(url);
    try {
      await new Promise<void>((resolve, reject) => {
        sdkWorker.onmessage = () => resolve();
        sdkWorker.onerror = reject;
        sdkWorker.postMessage(1);
      });
    } finally {
      sdkWorker.terminate();
      URL.revokeObjectURL(url);
    }
  });
  expect(await snapshot()).toEqual({ messages: 0, received: [], terminated: 0 });
  await frame.evaluate(() => window.__signalWorker.send(1));
  await expect.poll(snapshot).toEqual({ messages: 1, received: [1], terminated: 0 });
  await send(page, 'lifecycle.pause');
  await expect.poll(() => frame.evaluate(() => Reflect.get(window, '__gmPaused'))).toBe(true);
  await frame.evaluate(() => {
    window.__signalWorker.send(2);
    window.__signalWorker.send(3);
  });
  await expect.poll(snapshot).toEqual({ messages: 3, received: [1], terminated: 0 });
  await send(page, 'lifecycle.resume');
  await expect.poll(snapshot).toEqual({ messages: 3, received: [1, 2, 3], terminated: 0 });
  await send(page, 'lifecycle.dispose');
  await expect.poll(snapshot).toEqual({ messages: 3, received: [1, 2, 3], terminated: 1 });
  expect(pageErrors).toEqual([]);
  expect(external).toEqual([]);
  expect(await page.evaluate(() => window.__signalHost.csp)).toEqual([]);
});
