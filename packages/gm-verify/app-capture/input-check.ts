/** `gm qa inputs`: starts and plays one build in the app with touch, mouse, keyboard and controller (#4531). */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DesignDoc } from '@ogm/contracts/browser';
import type { Browser, Page } from 'playwright';
import { launch, launchWebkit } from '../src/browser';
import { pageExceededMemory } from '../src/browser-scope';
import {
  blindSteps,
  DECLARED,
  INPUT_CASES,
  INPUT_CHECK_RESULT,
  isPlay,
  leftTitle,
  planInputCheck,
  pressCounts,
  PRESSES,
  STARTED_SHARE,
  type InputCase,
  type InputPlan,
  type InputResult,
} from '../src/qa/input-check';
import { answered, changedCells, type Grid } from '../src/qa/reach';
import { pressAnswer, StateSearch, type PressAnswer, type StateSample } from '../src/qa/play-state';
import { exposeStandardPad } from '../src/qa/standard-pad';
import { serveStatic } from '../src/server';
import { sampleGrid } from './game-grid';
import { waitForGameShown } from './game-shown';
import {
  controlSet,
  heardCount,
  InputHand,
  setOnScreen,
  shownControls,
  watchControlSet,
  webkitTouch,
} from './input-hands';
import { openShell } from './open-shell';

const LOAD_MS = 180_000;
/** A title may still move in after the first frame. */
const TITLE_MS = 3_000;
const IDLE_MS = 2_500;
const STAY_MS = 1_000;
/** About as long as a press and the wait after it take. */
const HELD_MS = 900;
/**
 * How long a title is watched without a press, and how long a start may take: a title that turns into something else by
 * itself, such as a demo, would otherwise pass for a game that somebody started.
 */
const STARTED_MS = 15_000;
/** A start that loads a level may take longer; then the title is opened again and has to stay for as long. */
const SLOW_START_MS = 60_000;
const CONTROLS_MS = 30_000;
/** How long the controls are tried: an opening scene may play first. */
const PLAY_MS = 90_000;
/** A slow or busy browser presses rarely: it gets this many presses all the same, within the longest time. */
const FAIR_PRESSES = 16;
const LONGEST_PLAY_MS = 6 * 60_000;
/** A control is held for two answers of the game, so that no press falls between two pictures. */
const SLOWEST_ANSWER_MS = 3_000;
/** Held presses in one direction, some four seconds of walking. */
const PUSHES = 8;
/** A highlight that moves in a menu changes some three hundredths of the picture. */
const MOVED_SHARE = 0.05;
/** The case that shows whether a game without a title opens in play. */
const OPENS_IN = 'touch-tablet-chromium';
/** A press on a bare point says nothing when it misses, so it is made again when nothing answers, as a player does. */
const TRIES = 3;
/** How long a screen a tap opened may take to close after the closing tap. */
const CLOSE_MS = 3_000;
/** How long play may be gone, with nothing to press, before the round counts as over. */
const ROUND_OVER_MS = 30_000;
/** An empty answer that took this long was a timeout, not a game that has no state yet. */
const SILENT_MS = 5_000;

const [out, planJson] = process.argv.slice(2);
if (!out || !planJson) throw new Error('missing input check arguments');
/** A big game loads its world only now, for minutes on a slow host. A test of a menu that never ends waits less. */
const {
  dist,
  software,
  only,
  reachMs = 5 * 60_000,
} = JSON.parse(planJson) as { dist: string; software: boolean; only?: string[]; reachMs?: number };
const buildJson = (name: string): unknown => JSON.parse(readFileSync(resolve(dist, name), 'utf8'));
const web = fileURLToPath(new URL('./web/', import.meta.url));
const screenshotTimeout = software ? 30_000 : 15_000;

/** The ways to walk by name: keys and buttons of an action, and every direction of any stick. */
const MOVES = /^(?:move|stick)\b|(?:^|\.)(?:up|down|left|right)\b/iu;

/** The game did not do what a player needs; every other error is the host's. */
class GameFault extends Error {}

class Player {
  constructor(
    readonly item: InputCase,
    readonly plan: InputPlan,
    readonly page: Page,
    readonly reader: Page,
    readonly hand: InputHand,
  ) {}

  async #watch(ms: number): Promise<Grid[]> {
    const grids: Grid[] = [];
    const until = Date.now() + ms;
    do {
      if (grids.length) await this.page.waitForTimeout(150);
      grids.push(await sampleGrid(this.page, this.reader, screenshotTimeout));
    } while (Date.now() < until);
    return grids;
  }

  still(name: string): Promise<Buffer> {
    return this.page.screenshot({
      path: resolve(out!, `${this.item.id}-${name}.png`),
      scale: 'css',
      timeout: screenshotTimeout,
    });
  }

  async take(step: string): Promise<void> {
    const blind = this.item.way === 'keyboard' || this.item.way === 'controller' || step.startsWith('@');
    const idle = blind ? await this.#watch(IDLE_MS / 2) : [];
    for (let attempt = 1; ; attempt += 1) {
      await this.hand.step(step).catch((error: unknown) => {
        const reason = (error as Error).message.split('\n')[0]!;
        if (this.page.isClosed()) throw error;
        throw new GameFault(`"${step}": ${reason}`);
      });
      await this.page.waitForTimeout(700);
      if (!blind || step.startsWith('type:') || attempt === TRIES) return;
      if (answered(idle, await this.#watch(STAY_MS))) return;
    }
  }

  /** From the title to a started game: another picture, and the button that started it is gone. */
  async start(): Promise<number> {
    const { way } = this.item;
    const own = this.plan.tap!;
    const presses = own.filter((step) => !step.startsWith('type:') && step !== 'host:done');
    const last = presses.at(-1);
    const title = await this.#watch(STARTED_MS);
    this.#titleSet = await controlSet(this.page);
    if (!last) return this.#opensInPlay(title).then(() => 0);
    /* What a press has to do must not come by itself. */
    if ((await this.hand.shows(presses[0]!)) === false)
      throw new GameFault(`"${presses[0]}" is not on the title, or leaves it by itself`);
    if (last.startsWith('@') && leftTitle(title.slice(0, 5), title.slice(-3)) >= STARTED_SHARE)
      throw new GameFault(
        'the title changes by itself, so a start is not to be told from it: name the button with hit:',
      );
    const blind = way === 'keyboard' || way === 'controller';
    for (const step of blind ? blindSteps(this.plan, way) : own) await this.take(step);
    const pressed = Date.now();
    let took: number;
    for (;;) {
      const share = leftTitle(title, await this.#watch(STAY_MS));
      const shown = await this.hand.shows(last);
      took = Date.now() - pressed;
      if (share >= STARTED_SHARE && !shown) break;
      if (took < SLOW_START_MS) continue;
      const press = { touch: 'tap', mouse: 'click', keyboard: 'keys', controller: 'buttons' }[way];
      throw new GameFault(
        shown
          ? `"${last}" is still on the screen: the ${press} did not start the game`
          : `the title is still on the screen after ${own.join(' > ')} (${Math.round(share * 100)}% of it changed)`,
      );
    }
    /* Declared keys or buttons go all the way; otherwise the rest is confirmed like the start. */
    const rest = !blind
      ? this.plan.then
      : this.plan[way === 'keyboard' ? 'keys' : 'pad'].length
        ? []
        : blindSteps({ ...this.plan, tap: this.plan.then }, way);
    for (const step of rest) await this.take(step);
    await this.still('started');
    return took;
  }

  /** Whether the title, left alone for this long, is still the title. */
  async waitsForPress(ms: number): Promise<boolean> {
    const first = await this.#watch(STAY_MS);
    await this.page.waitForTimeout(ms);
    const button = this.plan.tap!.find((step) => !step.startsWith('type:'))!;
    return (await this.hand.shows(button)) ?? leftTitle(first, await this.#watch(STAY_MS)) < STARTED_SHARE;
  }

  /**
   * A game without a title has to be in play at once: its controls take the hero somewhere, which changes far more of
   * the picture than a highlight that moves in a menu, and nothing on the screen asks to be started.
   */
  async #opensInPlay(first: Grid[]): Promise<void> {
    /* A browser shows a controller to a page only from its first button on, and the app gives it a player then. */
    if (this.item.way === 'controller') await this.hand.pad(['south']);
    const button = await this.hand.startButton();
    if (button) throw new GameFault(`it opens with "${button}": declare it as start.tap instead of directToPlay`);
    if (leftTitle(first.slice(0, 5), first.slice(-3)) >= STARTED_SHARE)
      throw new GameFault('the first picture changes by itself, so play is not to be told from it: declare start.tap');
    /* The first screen is the same whatever the player holds, so one case decides it: walking changes too little of a
       slow or wide picture for all of them to. */
    if (this.item.id !== OPENS_IN) return void (await this.still('started'));
    const moves = this.hand.tries().filter(({ name }) => MOVES.test(name));
    let share = 0;
    for (const { press } of moves) {
      for (let push = 0; push < PUSHES; push += 1) await press();
      share = Math.max(share, leftTitle(first, await this.#watch(STAY_MS)));
      if (share >= MOVED_SHARE) return void (await this.still('started'));
    }
    throw new GameFault(
      `it does not open in play: moving changed ${Math.round(share * 100)}% of the picture; declare start.tap if it has a title`,
    );
  }

  /** The control set of the title. */
  #titleSet = 'gameplay';

  async reachesPlay(): Promise<void> {
    let set = '';
    for (const end = Date.now() + reachMs; Date.now() < end; await this.page.waitForTimeout(500)) {
      set = await controlSet(this.page);
      if (isPlay(set, this.#titleSet)) return;
    }
    throw new GameFault(
      `the declared way ends on a screen with the "${set}" controls, not in play: go on in start.then`,
    );
  }

  async controlsShown(): Promise<string> {
    let shown: string[] = [];
    for (const end = Date.now() + CONTROLS_MS; Date.now() < end; await this.page.waitForTimeout(500)) {
      shown = await shownControls(this.page);
      const set = setOnScreen(this.plan, shown, this.#titleSet);
      if (set) return set;
    }
    throw new GameFault(
      shown.length
        ? `on-screen controls are missing: only ${shown.join(', ')} of the gameplay set`
        : 'no on-screen controls after the start',
    );
  }

  /** How much of the picture changes for good in the same time without a press. */
  async #waited(): Promise<number> {
    const idle = await this.#watch(IDLE_MS);
    await this.page.waitForTimeout(HELD_MS);
    return changedCells(idle, await this.#watch(STAY_MS));
  }

  /** The game's own state as the app's replay has it; undefined when the game reports none. */
  #state(): Promise<StateSample | undefined> {
    return this.page.evaluate(async () => {
      type Replay = { keyframes?: { tick: number; state: unknown }[] } | undefined;
      const { game } =
        (window as unknown as { __ogmHost?: { game?: { captureReplay?(): Promise<Replay> } } }).__ogmHost ?? {};
      const frame = (await game?.captureReplay?.())?.keyframes?.at(-1);
      return frame && { tick: frame.tick, state: frame.state };
    });
  }

  /**
   * What a press changed in the game's own state that the game did not change by itself just before: a falling piece
   * changes its row all the time, but its column only for the player. No picture can tell these apart.
   */
  /** How long the game takes to answer now: a second for one picture, on a busy host. */
  #lag = 0;
  /**
   * Each question a game lets time out costs the whole timeout. Two in a row (asked only in play, after the game is ready,
   * so not while it loads) mark it silent: it is not asked until it sends the app anything again.
   */
  #timeouts = 0;
  #silentAt?: number;
  async #timedState(): Promise<StateSample | undefined> {
    if (this.#silentAt !== undefined) {
      if ((await heardCount(this.page)) === this.#silentAt) return undefined;
      this.#silentAt = undefined;
      this.#timeouts = 0;
    }
    const asked = Date.now();
    const now = await this.#state();
    const took = Date.now() - asked;
    this.#timeouts = !now && took >= SILENT_MS ? this.#timeouts + 1 : 0;
    if (this.#timeouts >= 2) {
      this.#silentAt = await heardCount(this.page);
      console.error(
        `${this.item.id}: the game gave no state twice in ${Math.round(took / 1000)} s; asked again once it speaks`,
      );
    }
    this.#lag = took;
    return now;
  }

  /** What the game's state did before a press and with it. */
  async #pressSeen(press: (atLeast?: number) => Promise<boolean>): Promise<PressAnswer | undefined> {
    const idle: StateSample[] = [];
    for (let sample = 0; sample < 4; sample += 1) {
      const now = await this.#timedState();
      if (!now) return undefined;
      idle.push(now);
      await this.page.waitForTimeout(500);
    }
    if (!(await press(Math.min(this.#lag * 2, SLOWEST_ANSWER_MS)))) return undefined;
    await this.page.waitForTimeout(Math.max(300, Math.min(this.#lag, SLOWEST_ANSWER_MS)));
    const after = await this.#timedState();
    return after && pressAnswer(idle, after);
  }

  /**
   * After a tap: whether it opened a screen out of play. The hand closes it again with the app's buttons, as a player
   * would, and the control proves nothing. A close the game draws on its canvas has no name the hand can find, so a
   * screen it cannot close is no proof either way.
   */
  async #leftPlay(name: string): Promise<boolean> {
    if (this.item.way !== 'touch') return false;
    const set = await controlSet(this.page);
    if (isPlay(set, this.#titleSet)) return false;
    console.error(`${this.item.id}: "${name}" opened the "${set}" screen`);
    for (const close of this.hand.closers(name)) {
      if (!(await close())) continue;
      for (const end = Date.now() + CLOSE_MS; Date.now() < end; await this.page.waitForTimeout(250))
        if (isPlay(await controlSet(this.page), this.#titleSet)) return true;
    }
    throw new Error(
      `a tap on "${name}" opened the "${set}" screen and no button of the app closes it; a close drawn by the game needs a person`,
    );
  }

  /** Tries the controls until presses have changed the picture, for good and more than waiting does. */
  async play(): Promise<string> {
    const left = new Set<string>();
    const tries = this.hand.tries().map(({ name, press }) => ({
      name,
      press: async (atLeast?: number) => {
        if (left.has(name) || !(await press(atLeast))) return false;
        if (!(await this.#leftPlay(name))) return true;
        left.add(name);
        return false;
      },
    }));
    let outOfPlay = 0;
    const counted: string[] = [];
    const search = new StateSearch<(typeof tries)[number]>();
    let pressed = 0;
    const started = Date.now();
    const over = () => Date.now() - started >= (pressed < FAIR_PRESSES ? LONGEST_PLAY_MS : PLAY_MS);
    while (!over()) {
      const before = pressed;
      const moved = await search.sweep(tries, ({ press }) => this.#pressSeen(press));
      if (moved) return moved.map(({ name }) => name).join(' and ');
      for (const { name, press } of tries) {
        const idle = await this.#watch(IDLE_MS);
        if (!(await press())) continue;
        pressed += 1;
        await this.page.waitForTimeout(300);
        const changed = changedCells(idle, await this.#watch(STAY_MS));
        /* WebKit takes seconds for one picture here, too few to tell a press from a falling piece. Chromium does that
           for the same controls; here the tap that started the game and one answer to a control have to do. */
        if (this.item.browser === 'webkit' && pressCounts(changed, 0)) return name;
        if (pressCounts(changed, 0) && pressCounts(changed, await this.#waited())) counted.push(name);
        if (counted.length === PRESSES) return [...new Set(counted)].join(' and ');
        if (over()) break;
      }
      if (pressed === before) {
        /* Nothing to press and no play on the screen: the round is over, and waiting out the longest time shows no more. */
        outOfPlay = isPlay(await controlSet(this.page), this.#titleSet) ? 0 : outOfPlay || Date.now();
        if (outOfPlay && Date.now() - outOfPlay >= ROUND_OVER_MS) break;
        await this.page.waitForTimeout(1_000);
      }
    }
    /* A slow host presses too rarely to say that nothing works, and a round can be over first. Neither is the game's
       fault, and neither is a proof: once more. */
    if (pressed && pressed < FAIR_PRESSES) throw new Error(`the host managed only ${pressed} presses`);
    if (!isPlay(await controlSet(this.page), this.#titleSet)) throw new Error('the round was over first');
    throw new GameFault(
      pressed ? `${pressed} presses changed nothing that would not change by itself` : 'no control could be pressed',
    );
  }
}

type Health = { crashed: boolean };
async function open(
  item: InputCase,
  server: { url: string },
  browser: Browser,
  reader: Page,
  plan: InputPlan,
  health: Health,
) {
  const { title } = buildJson('manifest.json') as { title?: string };
  const { page, context } = await openShell(browser, {
    game: { dist },
    server,
    web,
    design: buildJson('design/design.json') as DesignDoc,
    title: title ?? 'Game',
    deviceScaleFactor: 1,
    width: item.width,
    height: item.height,
    desktop: item.way !== 'touch',
    initScript: watchControlSet,
    onPage: async (opened) => {
      opened.on('crash', () => (health.crashed = true));
      if (item.way === 'controller') await opened.addInitScript(exposeStandardPad, { buttons: [], axes: [] });
    },
  });
  await waitForGameShown(page, LOAD_MS);
  await page.waitForTimeout(TITLE_MS);
  const touch =
    item.way !== 'touch'
      ? undefined
      : item.browser === 'webkit'
        ? webkitTouch(page)
        : await context.newCDPSession(page);
  return { context, player: new Player(item, plan, page, reader, new InputHand(item.way, page, plan, touch)) };
}

const firstLine = (error: unknown): string => (error as Error).message.split('\n')[0]!;

async function playCase(item: InputCase, server: { url: string }, plan: InputPlan): Promise<InputResult> {
  const started = await (item.browser === 'webkit' ? launchWebkit() : launch(software, true)).catch(
    (error: unknown) => error as Error,
  );
  if (started instanceof Error)
    return { id: item.id, verdict: 'inconclusive', reason: `${item.browser} did not start: ${firstLine(started)}` };
  const browser = started;
  const said: string[] = [];
  const health: Health = { crashed: false };
  const lost = () => (health.crashed = true);
  browser.on('disconnected', lost);
  try {
    /* A page of the same browser reads the pictures: a second browser beside WebKit has crashed it here. */
    const reader = await (await browser.newContext()).newPage();
    const { context, player } = await open(item, server, browser, reader, plan, health);
    await player.still('title');
    const took = await player.start();
    said.push(plan.tap!.length ? `started with ${item.way}` : 'starts by itself');
    await player.reachesPlay();
    if (item.way === 'touch') said.push(`controls: ${await player.controlsShown()}`);
    /* A mouse only has to start the game: whoever has one also has the keys, which are played on their own. */
    if (item.way !== 'mouse') {
      said.push(`${await player.play()} changed the game`);
      const skipped = player.hand.skipped();
      if (skipped.length) said.push(`not tried, as they leave play: ${skipped.join(', ')}`);
    }
    await player.still('played');
    await context.close();
    if (took > STARTED_MS) {
      const idle = await open(item, server, browser, reader, plan, health);
      if (!(await idle.player.waitsForPress(took)))
        throw new GameFault('the title goes on by itself, so the press proved nothing');
      await idle.context.close();
    }
    if (item.way === 'touch')
      for (const path of plan.text) {
        const other = await open(item, server, browser, reader, plan, health);
        for (const step of path) await other.player.take(step);
        await other.context.close();
        said.push(`typed at ${path[0]}`);
      }
    if (health.crashed || (await pageExceededMemory(browser))) throw new Error('the browser crashed');
    return { id: item.id, verdict: 'pass', reason: said.join('; ') };
  } catch (error) {
    /* A tab that dies in the middle of a step looks like a button that does nothing. Its own event can come just after. */
    await new Promise((settle) => setTimeout(settle, 1_000));
    const memory = await pageExceededMemory(browser);
    const crashed = health.crashed || memory;
    const reason = memory
      ? 'the page used more than its memory limit'
      : health.crashed
        ? 'the browser crashed'
        : firstLine(error);
    if (error instanceof GameFault && !crashed) {
      const page = browser.contexts().at(-1)?.pages()[0];
      await page
        ?.screenshot({ path: resolve(out!, `${item.id}-failed.png`), scale: 'css', timeout: screenshotTimeout })
        .catch(() => undefined);
      return { id: item.id, verdict: 'fail', reason };
    }
    const load = `load ${loadavg()[0]!.toFixed(0)}`;
    return { id: item.id, verdict: 'inconclusive', reason: `could not play (${load}): ${reason}` };
  } finally {
    browser.off('disconnected', lost);
    await browser.close();
  }
}

/*
 * Playwright takes a SIGTERM to close its browser, which would then count as one that crashed and be opened again. And
 * an API that is gone waits for no result, while the next one plays the same build into the same folder.
 */
process.on('SIGTERM', () => process.exit(143));
const parent = process.ppid;
setInterval(() => process.ppid !== parent && process.exit(143), 2_000).unref();

mkdirSync(out, { recursive: true });
const plan = planInputCheck(buildJson('manifest.json') as Parameters<typeof planInputCheck>[0]);
const results: InputResult[] = [
  plan.problems.length
    ? { id: DECLARED, verdict: 'fail', reason: plan.problems.join('; ') }
    : {
        id: DECLARED,
        verdict: 'pass',
        reason: ['start and controls are declared', ...plan.shortcuts.map((pair) => pair.join(' by '))].join('; '),
      },
];
const keep = () => writeFileSync(resolve(out, INPUT_CHECK_RESULT), JSON.stringify(results, null, 2));
keep();
if (plan.tap) {
  const server = await serveStatic(web);
  try {
    for (const item of INPUT_CASES) {
      if (only && !only.includes(item.id)) continue;
      const started = Date.now();
      let result = await playCase(item, server, plan);
      /* A stalled GPU or a busy host says nothing about the game: once more. */
      if (result.verdict === 'inconclusive') result = await playCase(item, server, plan);
      results.push(result);
      console.error(`${item.id} ${result.verdict} in ${Math.round((Date.now() - started) / 1000)} s: ${result.reason}`);
      keep();
    }
  } finally {
    await server.close();
  }
} else {
  for (const { id } of INPUT_CASES) results.push({ id, verdict: 'fail', reason: 'not played: no start is declared' });
  keep();
}
