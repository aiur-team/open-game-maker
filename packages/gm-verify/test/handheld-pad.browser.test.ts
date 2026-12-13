import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { profileById } from '@gm/host/input-profile';
import { build } from 'esbuild';
import type { Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { launch } from '../src/browser.js';
import { fakePadSpec, installFakePad, profileContext } from '../src/handheld/pad.js';
import { DRIVE_RESULT, driveJourney } from '../src/qa/drive.js';
import { soloJourneySchema, stepSchema } from '../src/qa/journey.js';
import { writeQaReport } from '../src/qa/look.js';
import { Player } from '../src/qa/player.js';
import { serveQaGame } from './qa-fixture-server.js';

let game: Awaited<ReturnType<typeof serveQaGame>>;
let browser: Browser;
let output: string;

beforeAll(async () => {
  output = mkdtempSync(join(tmpdir(), 'gm-handheld-pad-'));
  game = await serveQaGame();
  browser = await launch(true);
});

afterAll(async () => {
  await browser?.close();
  await game?.close();
  if (output) rmSync(output, { recursive: true, force: true });
});

describe('handheld QA journeys', () => {
  const miyoo = profileById('miyoo-mini-flip')!;

  it('exposes only the Mini controls and never installs the fake pad in the game iframe', async () => {
    const shell = await serveQaGame();
    const context = await browser.newContext(profileContext(miyoo));
    try {
      await context.addInitScript(installFakePad, fakePadSpec(miyoo));
      const page = await context.newPage();
      await page.goto(shell.url);
      await page.evaluate((url) => {
        const iframe = document.createElement('iframe');
        iframe.src = url;
        document.body.append(iframe);
      }, game.url);
      await page.frameLocator('iframe').getByText('Play', { exact: true }).waitFor();
      const child = page.frame({ url: game.url })!;
      expect(await child.evaluate(() => window.top === window)).toBe(false);
      expect(
        await child.evaluate(() => [Object.hasOwn(navigator, 'getGamepads'), window.__ogmPad === undefined]),
      ).toEqual([false, true]);

      const parent = await page.evaluate(() => {
        window.__ogmPad!.set([9, 10, 11, 16], [1, 1]);
        const pad = navigator.getGamepads()[0]!;
        return {
          id: pad.id,
          buttons: pad.buttons.flatMap((button, index) => (button.pressed ? [index] : [])),
          axes: pad.axes,
        };
      });
      expect(parent).toEqual({ id: 'OGM profile miyoo-mini-flip', buttons: [9, 16], axes: [0, 0, 0, 0] });

      const unplugged = await page.evaluate(() => {
        const events: { id: string; held: boolean; connected: boolean }[] = [];
        window.addEventListener('gamepaddisconnected', ({ gamepad }) => {
          events.push({
            id: gamepad.id,
            held: gamepad.buttons.some((button) => button.pressed),
            connected: gamepad.connected,
          });
        });
        window.__ogmPad!.unplug();
        window.__ogmPad!.unplug();
        return { events, gamepads: navigator.getGamepads().length };
      });
      expect(unplugged).toEqual({
        events: [{ id: 'OGM profile miyoo-mini-flip', held: false, connected: false }],
        gamepads: 0,
      });
    } finally {
      await context.close();
      await shell.close();
    }
  });

  it('drives named Miyoo controls through the production host poller and releases the held input', async () => {
    const page = await browser.newPage(profileContext(miyoo));
    try {
      await page.goto(game.url);
      const host = await build({
        stdin: {
          contents: `import { GamepadPoller } from '../host/src/gamepad.ts';
const poller = new GamepadPoller();
poller.setMapping({ move: 'dpad', jump: 'east' }, { move: 'stick', jump: 'button' });
window.samples = [];
poller.onFrame(frame => window.samples.push(frame.actions));
poller.start();`,
          resolveDir: process.cwd(),
          loader: 'ts',
        },
        bundle: true,
        write: false,
        format: 'iife',
      });
      await page.addScriptTag({ content: host.outputFiles[0]!.text });
      const player = new Player(page, output, { label: 'miyoo', touch: false, padSpec: fakePadSpec(miyoo) });
      const held = await player.run(stepSchema.parse({ do: 'pad', buttons: ['east', 'up'], holdMs: 150 }), 0);
      expect(held.ok, held.error).toBe(true);
      const samples = await page.evaluate(() => (window as unknown as { samples: unknown[] }).samples);
      expect(samples).toContainEqual({ move: { x: 0, y: -1 }, jump: true });
      expect(samples.at(-1)).toEqual({ move: { x: 0, y: 0 }, jump: false });
    } finally {
      await page.close();
    }
  });

  it('rejects a button missing from the profile selected by a journey', async () => {
    const journey = soloJourneySchema.parse({
      name: 'miyoo-r3',
      profile: 'miyoo-mini-flip',
      steps: [{ do: 'pad', buttons: ['r3'] }],
    });
    const result = await driveJourney(browser, game.url, journey, {
      outDir: output,
      ffmpegBinary: 'no-such-ffmpeg',
    });
    expect(result.verdict).toBe('fail');
    expect(result.steps[0]).toMatchObject({ ok: false, error: expect.stringContaining('has no r3 (button 11)') });
  });

  it.each([
    ['miyoo-mini-flip', 752, 560],
    ['rg35xx-plus', 640, 480],
  ])('records %s using a %i×%i viewport and positional pad inputs', async (profile, width, height) => {
    const journey = soloJourneySchema.parse({
      name: profile,
      profile,
      viewport: 'tablet',
      steps: [
        { do: 'pad', buttons: ['east'] },
        { do: 'expect', pixels: 'nonblank', timeoutMs: 3_000 },
        { do: 'shot', name: 'handheld' },
      ],
    });
    const result = await driveJourney(browser, game.url, journey, {
      outDir: output,
      viewport: 'phone',
      ffmpegBinary: 'no-such-ffmpeg',
    });
    expect(result.profile).toBe(profile);
    expect(result.steps.map((step) => step.error ?? 'ok')).toEqual(['ok', 'ok', 'ok']);
    expect(result.verdict).toBe('pass');
    const still = readFileSync(join(output, journey.name, result.steps[2]!.shot!));
    expect([still.readUInt32BE(16), still.readUInt32BE(20)]).toEqual([width, height]);
  });

  it('reports the Deck vendor ID and reinstalls only after a button on a new page', async () => {
    const profile = profileById('steam-deck')!;
    const spec = fakePadSpec(profile);
    const page = await browser.newPage(profileContext(profile));
    try {
      await page.goto(game.url);
      const player = new Player(page, output, { label: 'deck', touch: true, padSpec: spec });
      const buttons = stepSchema.parse({ do: 'pad', buttons: [0] });
      const axes = stepSchema.parse({ do: 'pad', axes: [1] });
      expect((await player.run(buttons, 0)).ok).toBe(true);
      expect(await page.evaluate(() => navigator.getGamepads()[0]?.id)).toBe(spec.id);
      expect(spec.id).toContain('Vendor: 28de Product: 11ff');
      expect(page.viewportSize()).toEqual({ width: 1280, height: 800 });
      expect((await player.run(axes, 1)).ok).toBe(true);
      await page.reload();
      expect((await player.run(axes, 2)).error).toContain('first step');
      expect((await player.run(buttons, 3)).ok).toBe(true);
    } finally {
      await page.close();
    }
  });

  it('reports an unrecognised input profile before opening a journey', async () => {
    const journey = soloJourneySchema.parse({
      name: 'unknown',
      profile: 'unknown',
      steps: [{ do: 'shot', name: 'x' }],
    });
    const outDir = join(output, 'unknown-profile-run');
    const dir = join(outDir, journey.name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, DRIVE_RESULT), '{"verdict":"pass"}');
    const result = await driveJourney(browser, game.url, journey, { outDir });
    expect(result).toMatchObject({
      verdict: 'fail',
      profile: 'unknown',
      skipped: 1,
      steps: [{ ok: false, error: 'unknown input profile unknown' }],
    });
    expect(JSON.parse(readFileSync(join(dir, DRIVE_RESULT), 'utf8'))).toEqual(result);
    expect(writeQaReport(outDir, []).verdict).toBe('fail');
  });
});
