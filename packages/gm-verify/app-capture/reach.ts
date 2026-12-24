/** `gm qa reach`: plays a build with one way of input at a time and stops at the first screen that answers nothing. */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DesignDoc } from '@ogm/contracts/browser';
import type { Page } from 'playwright';
import { launch } from '../src/browser';
import {
  answered,
  GRID,
  idleRange,
  REACH_RESULT,
  type Grid,
  type ReachInput,
  type ReachRun,
  type ReachWay,
} from '../src/qa/reach';
import { serveStatic } from '../src/server';
import { gameFrame, openShell } from './open-shell';
import { botHand } from './playtest-controls';

type Plan = {
  dist: string;
  ways: { way: ReachWay; inputs: ReachInput[] }[];
  seconds: number;
  software: boolean;
  scenario?: string;
};

const LOAD_MS = 180_000;
/** A game may take this long to act on an input (a fade, a slow frame) before the input counts as silent. */
const ANSWER_MS = 1_200;
/** Every input is tried again after this wait, so that a loading screen or a cutscene is not called dead. */
const SECOND_TRY_MS = 6_000;

const [out, planJson] = process.argv.slice(2);
if (!out || !planJson) throw new Error('missing reach arguments');
const plan = JSON.parse(planJson) as Plan;
const design = JSON.parse(readFileSync(resolve(plan.dist, 'design/design.json'), 'utf8')) as DesignDoc;
const manifest = JSON.parse(readFileSync(resolve(plan.dist, 'manifest.json'), 'utf8')) as { title?: string };
const web = fileURLToPath(new URL('./web/', import.meta.url));
const server = await serveStatic(web);
const firstLine = (error: unknown) => (error instanceof Error ? error.message : String(error)).split('\n')[0]!;

/** Average brightness per cell. `reader` is a page of its own, so measuring takes no time from the game. */
async function grid(page: Page, reader: Page): Promise<Grid> {
  const png = await page.locator('.game-frame iframe').screenshot({ scale: 'css', timeout: 30_000 });
  return reader.evaluate(
    async ({ image, columns, rows }) => {
      const bytes = Uint8Array.from(atob(image), (char) => char.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const { width, height } = bitmap;
      const context = new OffscreenCanvas(width, height).getContext('2d') as OffscreenCanvasRenderingContext2D;
      context.drawImage(bitmap, 0, 0);
      const { data } = context.getImageData(0, 0, width, height);
      const sums = new Array<number>(columns * rows).fill(0);
      const counts = new Array<number>(columns * rows).fill(0);
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++) {
          const cell = Math.floor((y * rows) / height) * columns + Math.floor((x * columns) / width);
          const at = (y * width + x) * 4;
          sums[cell]! += 0.2126 * data[at]! + 0.7152 * data[at + 1]! + 0.0722 * data[at + 2]!;
          counts[cell]! += 1;
        }
      return sums.map((sum, cell) => sum / Math.max(1, counts[cell]!));
    },
    { image: png.toString('base64'), ...GRID },
  );
}

async function play(way: ReachWay, inputs: ReachInput[]): Promise<ReachRun> {
  const started = Date.now();
  const run: ReachRun = { way, verdict: 'inconclusive', reason: '', answered: {}, silent: [], stills: [], seconds: 0 };
  const browser = await launch(plan.software, true);
  try {
    const size = way === 'keyboard' ? { width: 1280, height: 720, desktop: true } : { width: 390, height: 844 };
    const { page } = await openShell(browser, {
      game: { dist: plan.dist },
      server,
      web,
      design,
      title: manifest.title ?? 'Local game',
      deviceScaleFactor: 1,
      ...size,
      ...(plan.scenario ? { scenario: plan.scenario } : {}),
    });
    const reader = await (await browser.newContext()).newPage();
    const still = async (name: string) => {
      const file = `${way}-${name}.png`;
      await page.screenshot({ path: resolve(out!, file), timeout: 30_000 });
      run.stills.push(file);
    };
    await page.waitForFunction(() => !document.querySelector('.game-loading-layer:not(.is-done)'), null, {
      timeout: LOAD_MS,
    });
    const frame = gameFrame(page);
    if (!frame) throw new Error('game frame missing');
    await page.waitForTimeout(2_000);
    /* The opening "tap to play": every player clicks or taps once, also the ones who then only use keys. */
    const centre = [size.width / 2, size.height / 2] as const;
    if (way === 'keyboard') await page.mouse.click(...centre);
    else await page.touchscreen.tap(...centre);
    await page.waitForTimeout(3_000);
    await still('start');

    const hand = botHand(page, frame);
    const sent = new Set<string>();
    const until = Date.now() + plan.seconds * 1000;
    /** Sends every input once; true when at least one was answered. Taps on the picture wait until nothing else helps. */
    const round = async (): Promise<boolean> => {
      let any = false;
      for (const input of inputs) {
        if (any && (input.move.kind === 'tap' || Date.now() >= until)) break;
        const idle = [];
        for (let shot = 0; shot < 4; shot++) {
          idle.push(await grid(page, reader));
          await page.waitForTimeout(250);
        }
        const range = idleRange(idle);
        await hand.play(input.move, 250);
        sent.add(input.name);
        const wait = Date.now() + ANSWER_MS;
        do {
          if (answered(range, await grid(page, reader))) {
            run.answered[input.name] = (run.answered[input.name] ?? 0) + 1;
            any = true;
            break;
          }
        } while (Date.now() < wait);
      }
      return any;
    };
    let rounds = 0;
    let dead = false;
    while (Date.now() < until || rounds === 0) {
      rounds += 1;
      if (await round()) continue;
      await page.waitForTimeout(SECOND_TRY_MS);
      if (await round()) continue;
      dead = true;
      break;
    }
    await still(dead ? 'dead' : 'end');
    run.silent = [...sent].filter((name) => !run.answered[name]);
    run.verdict = dead ? 'fail' : 'pass';
    run.reason = dead
      ? `round ${rounds}: no ${way} input changes this screen, tried twice: ${inputs.length} inputs`
      : `${rounds} rounds, every screen answered`;
  } catch (error) {
    run.reason = `could not play (load ${loadavg()[0]!.toFixed(0)}): ${firstLine(error)}`;
  } finally {
    run.seconds = Math.round((Date.now() - started) / 1000);
    await browser.close();
  }
  return run;
}

try {
  mkdirSync(out, { recursive: true });
  const runs: ReachRun[] = [];
  for (const { way, inputs } of plan.ways) runs.push(await play(way, inputs));
  writeFileSync(resolve(out, REACH_RESULT), JSON.stringify(runs, null, 2));
} finally {
  await server.close();
}
