/** `gm qa reach`: plays a build with one way of input at a time and stops at the first screen that answers nothing. */
import { readFileSync, writeFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DesignDoc } from '@ogm/contracts/browser';
import type { CDPSession, Page } from 'playwright';
import { launch } from '../src/browser';
import { pageExceededMemory } from '../src/browser-scope';
import { hostControl } from '../src/qa/host-control';
import { answered, REACH_RESULT, type Grid, type ReachInput, type ReachRun, type ReachWay } from '../src/qa/reach';
import { serveStatic } from '../src/server';
import { FRAME, sampleGrid } from './game-grid';
import { waitForGameShown } from './game-shown';
import { openShell } from './open-shell';
import { touchControl } from './playtest-controls';
import { captureStill, ScreenshotTimeout } from './still';

type Plan = {
  dist: string;
  ways: { way: ReachWay; inputs: ReachInput[] }[];
  seconds: number;
  software: boolean;
  scenario?: string;
};

const LOAD_MS = 180_000;
/** Long enough to see a title's lightning or a blinking prompt come round. */
const IDLE_MS = 2_500;
const HOLD_MS = 250;
/** An answer may fade in, then has to stay for this long. */
const SETTLE_MS = 500;
const STAY_MS = 1_200;
const SHOT_GAP_MS = 150;
/** A screen that answered nothing may be a scene that plays by itself: it gets this long before the second try. */
const SECOND_TRY_MS = 6_000;
const TAPS_IN_ROW = 5;

const [out, planJson] = process.argv.slice(2);
if (!out || !planJson) throw new Error('missing reach arguments');
const plan = JSON.parse(planJson) as Plan;
const buildJson = (name: string): unknown => JSON.parse(readFileSync(resolve(plan.dist, name), 'utf8'));
const web = fileURLToPath(new URL('./web/', import.meta.url));
const screenshotTimeout = plan.software ? 30_000 : 10_000;

const PAUSED = '.platform-pause-dialog:is([aria-label="Paused"], [aria-label="Game menu"])';

/** Taps one row of the picture, never the app's own buttons over it. An odd number, so an on-off switch stays changed. */
async function tapRow(page: Page, fraction: number): Promise<boolean> {
  const box = await page.locator(FRAME).boundingBox();
  if (!box) throw new Error('game frame is hidden');
  let tapped = false;
  for (let index = 0; index < TAPS_IN_ROW; index++) {
    const point = { x: box.x + ((index + 0.5) / TAPS_IN_ROW) * box.width, y: box.y + fraction * box.height };
    const game = await page.evaluate(
      ({ x, y }) => !!document.elementFromPoint(x, y)?.matches('iframe, [data-ogm-touch-surface]'),
      point,
    );
    if (!game) continue;
    await page.touchscreen.tap(point.x, point.y);
    tapped = true;
  }
  return tapped;
}

/** One player: sends inputs one at a time and keeps what the present screen looks like without an answer. */
class Hand {
  readonly sent = new Set<string>();
  readonly #textBox;
  #idle: Grid[] = [];

  constructor(
    readonly way: ReachWay,
    readonly page: Page,
    readonly reader: Page,
    readonly touch: CDPSession,
    readonly run: ReachRun,
  ) {
    this.#textBox = page.locator('dialog[data-gm-text-entry][open]');
  }

  async #watch(ms: number): Promise<Grid[]> {
    const until = Date.now() + ms;
    const grids: Grid[] = [];
    do {
      if (grids.length) await this.page.waitForTimeout(SHOT_GAP_MS);
      grids.push(await sampleGrid(this.page, this.reader, screenshotTimeout));
    } while (Date.now() < until);
    return grids;
  }

  /** Sends one input; false when the screen has no such control now. */
  async #send({ move }: ReachInput): Promise<boolean> {
    if (move.kind === 'key') await this.page.keyboard.press(move.key, { delay: HOLD_MS });
    else if (move.kind === 'tap') return tapRow(this.page, move.y);
    else return (await touchControl(this.page, this.touch, move, HOLD_MS)) !== null;
    return true;
  }

  async #answers(name: string, send: () => Promise<boolean>): Promise<boolean> {
    if (!(await send())) return false;
    this.sent.add(name);
    await this.page.waitForTimeout(SETTLE_MS);
    /* The app's pause menu is the app's answer, not the game's. Escape closes it again. */
    if (await this.page.locator(PAUSED).isVisible()) {
      await this.page.keyboard.press('Escape');
      this.#idle = await this.#watch(IDLE_MS);
      return false;
    }
    const after = await this.#watch(STAY_MS);
    if (!answered(this.#idle, after)) {
      this.#idle.push(...after);
      return false;
    }
    this.run.answered[name] = (this.run.answered[name] ?? 0) + 1;
    this.#idle = await this.#watch(IDLE_MS);
    return true;
  }

  /** Sends every input once; true when at least one answered. Taps are tried only when no declared control helped. */
  async round(inputs: readonly ReachInput[], until: number): Promise<boolean> {
    let any = false;
    this.#idle = await this.#watch(IDLE_MS);
    for (const input of inputs) {
      if (any && (input.move.kind === 'tap' || Date.now() >= until)) break;
      /* The app asks for text in a box of its own, which takes Enter or its Done button whatever the game binds. */
      if (await this.#textBox.isVisible())
        any =
          (await this.#answers('text box', async () => {
            if (this.way === 'keyboard') await this.page.keyboard.press('Enter');
            else await hostControl(this.page, 'host:done')!.tap();
            return true;
          })) || any;
      any = (await this.#answers(input.name, () => this.#send(input))) || any;
    }
    return any;
  }
}

async function play(way: ReachWay, inputs: readonly ReachInput[], server: { url: string }): Promise<ReachRun> {
  const started = Date.now();
  const run: ReachRun = { way, verdict: 'inconclusive', reason: '', answered: {}, silent: [], stills: [], seconds: 0 };
  const browser = await launch(plan.software, true);
  try {
    const { title } = buildJson('manifest.json') as { title?: string };
    const { page, context } = await openShell(browser, {
      game: { dist: plan.dist },
      server,
      web,
      design: buildJson('design/design.json') as DesignDoc,
      title: title ?? 'Local game',
      deviceScaleFactor: 1,
      ...(way === 'keyboard' ? { width: 1280, height: 720, desktop: true } : { width: 390, height: 844 }),
      ...(plan.scenario ? { scenario: plan.scenario } : {}),
    });
    const still = async (name: string) => {
      const file = `${way}-${name}.png`;
      await captureStill(page, resolve(out!, file), file, screenshotTimeout);
      run.stills.push(file);
    };
    await waitForGameShown(page, LOAD_MS);
    /* No opening click: the keys have to work without one. */
    await still('start');
    const reader = await (await browser.newContext()).newPage();
    const hand = new Hand(way, page, reader, await context.newCDPSession(page), run);
    const until = Date.now() + plan.seconds * 1000;
    let rounds = 0;
    let dead = false;
    while (!dead && (rounds === 0 || Date.now() < until)) {
      rounds += 1;
      if (await hand.round(inputs, until)) continue;
      await page.waitForTimeout(SECOND_TRY_MS);
      dead = !(await hand.round(inputs, until));
    }
    await still(dead ? 'dead' : 'end');
    run.silent = inputs.filter(({ name, move }) => move.kind !== 'tap' && !run.answered[name]).map(({ name }) => name);
    if (!hand.sent.size) run.reason = 'no input was on the screen';
    else if (dead) {
      run.verdict = 'fail';
      run.reason = `round ${rounds}: none of ${hand.sent.size} ${way} inputs changed this screen, tried twice`;
    } else {
      run.verdict = 'pass';
      run.reason = `every screen answered in ${rounds} rounds`;
    }
  } catch (error) {
    if (error instanceof ScreenshotTimeout) throw error;
    const message = error instanceof Error ? error.message : String(error);
    run.reason = `could not play (load ${loadavg()[0]!.toFixed(0)}): ${message.split('\n')[0]}`;
  } finally {
    if (await pageExceededMemory(browser)) {
      run.verdict = 'inconclusive';
      run.reason = 'could not play: the page used more than its memory limit';
    }
    await browser.close();
    run.seconds = Math.round((Date.now() - started) / 1000);
  }
  return run;
}

const server = await serveStatic(web);
try {
  const runs: ReachRun[] = [];
  for (const { way, inputs } of plan.ways) {
    runs.push(await play(way, inputs, server));
    /* After each way, so a timeout in the second keeps what the first found. */
    writeFileSync(resolve(out, REACH_RESULT), JSON.stringify(runs, null, 2));
  }
} catch (error) {
  if (!(error instanceof ScreenshotTimeout)) throw error;
  console.error(error.message);
  process.exitCode = 42;
} finally {
  await server.close();
}
