/** `gm qa playtest`: plays every mode of a local game build in the real app shell and reports what broke. */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Frame, type Page } from 'playwright';
import type { DesignDoc } from '@ogm/contracts/browser';
import { captureFile } from '../../../apps/web/e2e/support/shell-capture-files';
import { serveStatic } from '../src/server';
import { launch } from '../src/browser';
import { pageExceededMemory } from '../src/browser-scope';
import { hasFfmpeg } from '../src/capture';
import { hostControl } from '../src/qa/host-control';
import { encodeReviewClip } from '../src/qa/media';
import { feelSummary, pacingSummary, type FeelSample } from '../src/probe-trace';
import {
  addOnce,
  botMoves,
  comparePlaytestBaseline,
  PLAYTEST_BASELINE_SEED,
  judgeSample,
  PLAYTEST_RESULT,
  PLAYTEST_SIZES,
  type BotKey,
  type PlaytestRun,
} from '../src/qa/playtest';

import { gameFrame, openShell, type ShellOptions } from './open-shell';
import { inspectPlayArea } from './play-area-dom';
import { inspectPlaytest } from './playtest-dom';
import { captureStill, ScreenshotTimeout } from './still';

type Plan = {
  game: ShellOptions['game'];
  modes: { id: string; taps: string[] }[];
  seconds: number;
  seed: number;
  keys: BotKey[];
  /** False for a game whose manifest sets `playArea: false`: it has no board to count or overlap. */
  board: boolean;
  software: boolean;
  /** Start every mode in this declared scenario (`?scenario=`) instead of the title. */
  scenario?: string;
  /** `feel`: sample probes() every frame and report hit-stop frames, input latency and pacing. */
  probe?: 'feel';
  /** Test fixtures only: one size and short waits. */
  fast?: boolean;
  /** Run a fixed seed-1 reference bot beside each selected-seed candidate run. */
  compareBaseline?: boolean;
  /**
   * Publish's review clip: the first size only, and bot play bounded by wall-clock `seconds`. Under host load every
   * tap waits seconds for the game's renderer, so 15 s of moves took 8+ minutes a run (core #2363).
   */
  reviewClip?: boolean;
};

const MOVE_MS = 250;
const LOAD_MS = 180_000;

const [out, planJson] = process.argv.slice(2);
if (!out || !planJson) throw new Error('missing playtest arguments');
const plan = JSON.parse(planJson) as Plan;
/** A build file as JSON: read from the local build, or fetched from the hosted one. */
async function buildJson(name: string): Promise<unknown> {
  if ('url' in plan.game) {
    const response = await fetch(new URL(name, plan.game.url));
    if (!response.ok) throw new Error(`hosted build ${name}: HTTP ${response.status}`);
    return response.json();
  }
  const file = captureFile(plan.game.dist, name);
  return file ? JSON.parse(readFileSync(file, 'utf8')) : null;
}
const hosted = 'url' in plan.game && !!plan.game.credentialFile;
const design = (hosted ? {} : await buildJson('design/design.json')) as DesignDoc;
if (!design) throw new Error('game build is missing design/design.json');
const manifest = (hosted ? {} : ((await buildJson('manifest.json').catch(() => null)) ?? {})) as { title?: unknown };
const title = typeof manifest.title === 'string' ? manifest.title : 'Local game';
const web = fileURLToPath(new URL('./web/', import.meta.url));
const screenshotTimeout = plan.software ? 30_000 : 10_000;
const ffmpeg = hasFfmpeg();
const server = await serveStatic(web);
const runs: PlaytestRun[] = [];

/** The board rect in page pixels, or the whole game frame when the game declares none. */
async function boardBox(page: Page, frame: Frame) {
  const box = await (await frame.frameElement()).boundingBox();
  if (!box) throw new Error('game frame is hidden');
  const board = await frame.evaluate(() => {
    const rect = document.querySelector('[data-gm-play-area]')?.getBoundingClientRect();
    return rect && rect.width > 0 ? { x: rect.left, y: rect.top, width: rect.width, height: rect.height } : null;
  });
  const scale = box.width / (await frame.evaluate(() => innerWidth));
  return board
    ? {
        x: box.x + board.x * scale,
        y: box.y + board.y * scale,
        width: board.width * scale,
        height: board.height * scale,
      }
    : box;
}

/** Records the game's probes() every animation frame (at most ten minutes of them) into window.__gmFeel. */
function startFeelSampler() {
  const w = window as unknown as { __gm?: { probes?(): Record<string, unknown> }; __gmFeel?: unknown[] };
  const samples: unknown[] = [];
  w.__gmFeel = samples;
  const sample = () => {
    const probes = typeof w.__gm?.probes === 'function' ? w.__gm.probes() : undefined;
    if (probes && samples.length < 36_000) samples.push({ ms: performance.now(), probes });
    requestAnimationFrame(sample);
  };
  requestAnimationFrame(sample);
}

const firstLine = (error: unknown) => (error instanceof Error ? error.message : String(error)).split('\n')[0]!;

async function sample(frame: Frame) {
  let playArea: string | undefined;
  if (plan.board)
    try {
      await frame.evaluate(inspectPlayArea, null);
    } catch (error) {
      playArea = firstLine(error).replace(/^.*?Error: /, '');
    }
  return judgeSample({ ...(await frame.evaluate(inspectPlaytest)), ...(playArea ? { playArea } : {}) }, plan);
}

async function gameProgressMetrics(frame: Frame): Promise<Record<string, number> | undefined> {
  return frame.evaluate(() => {
    const probes = (window as unknown as { __gm?: { probes?(): Record<string, unknown> } }).__gm?.probes?.();
    if (!probes) return undefined;
    const metrics: Record<string, number> = {};
    for (const [name, value] of Object.entries(probes)) {
      if (
        /score|progress|level|stage|wave|distance|points/i.test(name) &&
        typeof value === 'number' &&
        Number.isFinite(value)
      )
        metrics[name] = value;
    }
    return Object.keys(metrics).length ? metrics : undefined;
  });
}

async function playOne(
  mode: Plan['modes'][number],
  width: number,
  height: number,
  record: boolean,
  bot: 'candidate' | 'baseline',
  seed: number,
): Promise<PlaytestRun> {
  const size = `${width}x${height}`;
  const dir = resolve(out, mode.id);
  const videoDir = resolve(dir, '.video');
  if (record) rmSync(resolve(dir, 'clip.mp4'), { force: true });
  const run: PlaytestRun = { mode: mode.id, viewport: size, bot, seed, failures: [], unchecked: [] };
  const browser = await launch(plan.software, true);
  let video: string | undefined;
  let clipStartS: number | undefined;
  try {
    const shell = await openShell(browser, {
      game: plan.game,
      server,
      web,
      design,
      title,
      width,
      height,
      deviceScaleFactor: 1,
      gameConsole: true,
      seed,
      ...(record ? { videoDir } : {}),
      ...(plan.scenario ? { scenario: plan.scenario } : {}),
    });
    const { context, page, errors } = shell;
    const recording = page.video();
    try {
      await page.waitForTimeout(plan.fast ? 500 : 3_000);
      const game = page.frameLocator('.game-frame iframe');
      // The shell's loading layer covers the game, and takes taps, until the game reports its first frame.
      await page
        .waitForFunction(() => document.querySelector('.game-loading-layer:not(.is-done)') === null, null, {
          timeout: LOAD_MS,
        })
        .catch(() => {
          throw new Error(`the game was still loading after ${LOAD_MS / 1000} s`);
        });
      if (await page.getByRole('button', { name: 'Try again', exact: true }).isVisible())
        throw new Error('the shell gave up loading the game (its load stalled)');
      for (const text of mode.taps) {
        await (hostControl(page, text) ?? game.getByText(text, { exact: true }).first()).tap({ timeout: 45_000 });
        await page.waitForTimeout(plan.fast ? 300 : 1_200);
      }
      await page.waitForTimeout(plan.fast ? 300 : 2_000);
      const frame = gameFrame(page);
      if (!frame) throw new Error('game frame missing');
      await page.locator('.game-frame iframe').focus();
      clipStartS = Math.max(0, (Date.now() - shell.recordingStartedAt) / 1000);
      const inputsMs: number[] = [];
      if (plan.probe === 'feel') await frame.evaluate(startFeelSampler);
      const moves = botMoves(plan.keys, seed, Math.max(1, Math.round((plan.seconds * 1000) / MOVE_MS)));
      const playUntil = Date.now() + plan.seconds * 1000;
      for (const [index, move] of moves.entries()) {
        if (plan.probe === 'feel') inputsMs.push(await frame.evaluate(() => performance.now()));
        if (move.kind === 'key') await page.keyboard.press(move.key, { delay: 40 });
        else {
          const box = await boardBox(page, frame);
          await page.touchscreen.tap(box.x + move.x * box.width, box.y + move.y * box.height);
        }
        await page.waitForTimeout(MOVE_MS);
        const last = index === moves.length - 1 || (plan.reviewClip === true && Date.now() >= playUntil);
        if (index % 4 === 3 || last) {
          const found = await sample(frame);
          addOnce(run.failures, found.failures);
          addOnce(run.unchecked, found.unchecked);
          const currentMetrics = await gameProgressMetrics(frame);
          if (currentMetrics) run.metrics = currentMetrics;
        }
        if (last) break;
      }
      if (bot === 'candidate' && plan.compareBaseline && !run.metrics)
        run.unchecked.push('baseline: game exposes no numeric score or progress probes');
      if (plan.probe === 'feel') {
        const samples = await frame.evaluate(() => (window as unknown as { __gmFeel?: FeelSample[] }).__gmFeel ?? []);
        if (!samples.length) run.unchecked.push('feel: the game reports no probes()');
        else {
          run.feel = feelSummary(samples, inputsMs);
          const start = samples[0]!.ms;
          run.pacing = pacingSummary(
            samples.map(({ ms, probes }, index) => ({
              ...probes,
              tick: Number(probes.tick ?? index),
              t: (ms - start) / 1000,
            })),
          );
        }
      }
      run.still = `${mode.id}/${bot === 'candidate' ? '' : 'baseline-'}${size}.png`;
      await captureStill(page, resolve(out, run.still), `${mode.id} at ${size}`, screenshotTimeout);
    } catch (error) {
      if (!run.still) {
        run.still = `${mode.id}/${bot === 'candidate' ? '' : 'baseline-'}${size}-failed.png`;
        await captureStill(page, resolve(out, run.still), `${mode.id} failure at ${size}`, screenshotTimeout).catch(
          (failure: unknown) => {
            delete run.still;
            run.unchecked.push(`failure still: ${firstLine(failure)}`);
          },
        );
      }
      throw error;
    } finally {
      addOnce(run.failures, errors);
      await context.close();
      video = await recording?.path();
    }
  } catch (error) {
    if (await pageExceededMemory(browser)) {
      run.failures.push('page exceeded 4 GB');
    } else {
      if (error instanceof ScreenshotTimeout) throw error;
      run.failures.push(`could not play: ${firstLine(error)}`);
    }
  } finally {
    if ((await pageExceededMemory(browser)) && !run.failures.includes('page exceeded 4 GB'))
      run.failures.push('page exceeded 4 GB');
    await browser.close();
  }
  if (record) {
    if (!video || clipStartS === undefined) run.failures.push('clip: gameplay was not ready');
    else if (!ffmpeg) run.unchecked.push('clip: ffmpeg missing');
    else
      try {
        encodeReviewClip(video, resolve(out, `${mode.id}/clip.mp4`), clipStartS);
        run.clip = `${mode.id}/clip.mp4`;
      } catch (error) {
        run.failures.push(`clip: ${firstLine(error)}`);
      }
    rmSync(videoDir, { recursive: true, force: true });
  }
  return run;
}

try {
  mkdirSync(out, { recursive: true });
  const sizes = plan.fast || plan.reviewClip ? PLAYTEST_SIZES.slice(0, 1) : PLAYTEST_SIZES;
  for (const mode of plan.modes) {
    mkdirSync(resolve(out, mode.id), { recursive: true });
    for (const [index, [width, height]] of sizes.entries()) {
      console.error(`playtest: ${mode.id} at ${width}x${height}`);
      const candidate = await playOne(mode, width, height, index === 0, 'candidate', plan.seed);
      runs.push(candidate);
      if (plan.compareBaseline) {
        const baseline = await playOne(mode, width, height, false, 'baseline', PLAYTEST_BASELINE_SEED);
        candidate.baselineComparison = comparePlaytestBaseline(candidate, baseline);
        if (candidate.metrics && !baseline.metrics)
          candidate.unchecked.push('baseline: fixed bot did not expose matching score or progress probes');
        runs.push(baseline);
      }
    }
  }
  writeFileSync(resolve(out, PLAYTEST_RESULT), JSON.stringify(runs, null, 2));
} catch (error) {
  if (!(error instanceof ScreenshotTimeout)) throw error;
  console.error(error.message);
  process.exitCode = 42;
} finally {
  await server.close();
}
