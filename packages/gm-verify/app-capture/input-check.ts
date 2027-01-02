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
  planOn,
  STARTED_SHARE,
  type InputCase,
  type InputPlan,
  type InputResult,
} from '../src/qa/input-check';
import { answered, type Grid } from '../src/qa/reach';
import { exposeStandardPad } from '../src/qa/standard-pad';
import { serveStatic } from '../src/server';
import { checkArguments } from './check-arguments';
import { goOn } from './go-on';
import { cutOff, endWithParent, OutOfTime, type Health } from './case-end';
import { CaseFacts, countFrames } from './case-facts';
import { sampleGrid } from './game-grid';
import { GameState } from './game-state';
import { bridgeReady, waitForGameShown } from './game-shown';
import { controlSet, controlSets, InputHand, MOVES, pointer, watchControlSet } from './input-hands';
import { openBrowser } from './elsewhere';
import { InputPlay } from './input-play';
import { IDLE_MS, LOAD_MS, SLOW_START_MS, STARTED_MS, STAY_MS, TITLE_MS } from './input-times';
import { openShell } from './open-shell';
import { markFinal, playAgain } from './play-again';
import { GameFault, LONGEST_PLAY_MS, NothingMoved } from './play-terms';
import { stickMovesState } from './stick-play';

/** Held presses in one direction, some four seconds of walking. */
const PUSHES = 8;
/** A highlight that moves in a menu changes some three hundredths of the picture. */
const MOVED_SHARE = 0.05;
/** The case that shows whether a game without a title opens in play. */
const OPENS_IN = 'touch-tablet-chromium';
/** A press on a bare point says nothing when it misses, so it is made again when nothing answers, as a player does. */
const TRIES = 3;
/** How long a press may take to start the next round before it is made again. */
const AGAIN_MS = 5_000;

const { out, dist, software, sandbox, only, reachMs, caseMs } = checkArguments();
const buildJson = (name: string): unknown => JSON.parse(readFileSync(resolve(dist, name), 'utf8'));
const web = fileURLToPath(new URL('./web/', import.meta.url));
const screenshotTimeout = software ? 30_000 : 15_000;

class Player {
  constructor(
    readonly item: InputCase,
    readonly plan: InputPlan,
    readonly page: Page,
    readonly reader: Page,
    readonly hand: InputHand,
    /** Keeps what the case is doing, for one that takes too long. */
    readonly doing: (what: string) => void,
    /** Time out of play, in which nothing could be pressed. */
    readonly away: (ms: number) => void = () => undefined,
  ) {}

  async watch(ms: number): Promise<Grid[]> {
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
      path: resolve(out, `${this.item.id}-${name}.png`),
      scale: 'css',
      timeout: screenshotTimeout,
    });
  }

  async take(step: string): Promise<void> {
    const blind = this.item.way === 'keyboard' || this.item.way === 'controller' || step.startsWith('@');
    const idle = blind ? await this.watch(IDLE_MS / 2) : [];
    for (let attempt = 1; ; attempt += 1) {
      await this.hand.step(step).catch((error: unknown) => {
        const reason = (error as Error).message.split('\n')[0]!;
        if (this.page.isClosed()) throw error;
        throw new GameFault(`"${step}": ${reason}`);
      });
      await this.page.waitForTimeout(700);
      if (!blind || step.startsWith('type:') || attempt === TRIES) return;
      if (answered(idle, await this.watch(STAY_MS))) return;
    }
  }

  /** What the start presses on the game's own picture. */
  get #presses(): string[] {
    return this.plan.tap!.filter((step) => !step.startsWith('type:') && step !== 'host:done');
  }

  /** The way from the title into play. Declared keys or buttons go all of it; otherwise the rest is confirmed like the start. */
  #steps(): { first: string[]; rest: string[] } {
    const { item, plan } = this;
    if (item.way !== 'keyboard' && item.way !== 'controller') return { first: plan.tap!, rest: plan.then };
    const declared = plan[item.way === 'keyboard' ? 'keys' : 'pad'].length > 0;
    return {
      first: blindSteps(plan, item.way),
      rest: declared ? [] : blindSteps({ ...plan, tap: plan.then }, item.way),
    };
  }

  /** Whether everything the start presses has left the screen. A bare point never says so. */
  async #gone(presses: readonly string[]): Promise<boolean> {
    for (const step of presses) if ((await this.hand.shows(step)) !== false) return false;
    return true;
  }

  #setsBefore = 0;
  /** Whether the game has asked for controls of play since the start, other than the title's. */
  async #played(): Promise<boolean> {
    const since = (await controlSets(this.page)).slice(this.#setsBefore);
    return since.some((set) => set !== this.titleSet && isPlay(set, this.titleSet));
  }

  /** What the start presses and what was gone once it had: seeing it again means that the title is back. */
  #marks: string[] = [];
  async titleBack(): Promise<boolean> {
    for (const step of this.#marks) if (await this.hand.shows(step)) return true;
    return false;
  }

  /** The control set is one of play, the title is not back, and nothing of the app takes the presses. */
  async inPlay(): Promise<boolean> {
    if (!isPlay(await controlSet(this.page), this.titleSet) || (await this.hand.covered())) return false;
    return !(await this.titleBack());
  }

  /**
   * Opens the game as for somebody who never played it. After a mere reload the app brings back the round it kept, in
   * play or on its last screen. It writes that while its page closes, so all of it is cleared from another page.
   */
  async #openFresh(): Promise<void> {
    const { page } = this;
    const game = page.url();
    const empty = new URL('/qa-empty', game).href;
    await page.route(empty, (route) => route.fulfill({ contentType: 'text/html', body: '' }));
    await page.goto(empty);
    await page.evaluate(() => sessionStorage.clear());
    await page.context().setStorageState({ cookies: [], origins: [] });
    await page.goto(game);
    await bridgeReady(page);
    await waitForGameShown(page, LOAD_MS);
    await page.waitForTimeout(TITLE_MS);
  }

  /** Starts the next round, from the title if the game went back there, else from a fresh one. Ends as soon as play is there. */
  async again(): Promise<void> {
    this.doing('starting the next round');
    const [start] = this.#presses;
    if (start && this.#boxToTitle) this.#boxToTitle = await this.hand.titleAfterBox(start);
    if (!start || (await this.hand.shows(start)) !== true) await this.#openFresh();
    const { first, rest } = this.#steps();
    const steps = [...first, ...rest];
    for (const [index, step] of steps.slice(0, -1).entries()) {
      await this.take(step).catch((error: Error) => {
        /* It started once, so this is no fault of the game. */
        throw new Error(`the next round did not start: ${error.message}`);
      });
      /* As at the start: a press before the title has gone is lost, or only completes a page that types itself out. */
      if (index === first.length - 1 && rest.length) await this.#titleGone();
    }
    const last = steps.at(-1);
    const blind = this.item.way === 'keyboard' || this.item.way === 'controller';
    for (let attempt = 0, end = Date.now() + SLOW_START_MS; Date.now() < end;) {
      if (last && attempt < TRIES && (!attempt || blind || (await this.titleBack()))) await this.hand.step(last);
      attempt += 1;
      const wait = attempt < TRIES ? Date.now() + AGAIN_MS : end;
      for (; Date.now() < wait; await this.page.waitForTimeout(100)) if (await this.inPlay()) return;
    }
    throw new Error('the round was over and the next one did not start');
  }

  goOn(there: () => Promise<boolean>): Promise<boolean> {
    this.doing('going on to the next life');
    return goOn(this.hand, { ...this.#steps(), start: this.#presses[0] }, there);
  }

  /** False once the game did not go back to its title from the text box that ended a round: it is not waited for again. */
  #boxToTitle = true;
  /** Waits, as the start does, until the presses that start the game have left the screen, looking at least once. */
  async #titleGone(): Promise<void> {
    for (const end = Date.now() + SLOW_START_MS; Date.now() < end;) {
      await this.watch(STAY_MS);
      if (await this.#gone(this.#presses)) return;
    }
  }

  /** From the title to a started game: another picture, and the button that started it is gone. */
  async start(): Promise<number> {
    this.doing('starting the game');
    const { way } = this.item;
    const own = this.plan.tap!;
    const presses = this.#presses;
    const last = presses.at(-1);
    const title = await this.watch(STARTED_MS);
    this.titleSet = await controlSet(this.page);
    if (!last) return this.#opensInPlay(title).then(() => 0);
    /* What a press has to do must not come by itself. */
    if ((await this.hand.shows(presses[0]!)) === false)
      throw new GameFault(`"${presses[0]}" is not on the title, or leaves it by itself`);
    if (last.startsWith('@') && leftTitle(title.slice(0, 5), title.slice(-3)) >= STARTED_SHARE)
      throw new GameFault(
        'the title changes by itself, so a start is not to be told from it: name the button with hit:',
      );
    const { first, rest } = this.#steps();
    this.#setsBefore = (await controlSets(this.page)).length;
    for (const step of first) await this.take(step);
    const pressed = Date.now();
    let took: number;
    for (;;) {
      const share = leftTitle(title, await this.watch(STAY_MS));
      const shown = await this.hand.shows(last);
      took = Date.now() - pressed;
      if (share >= STARTED_SHARE && !shown) break;
      /* On a phone a new screen may change little of the picture, and a round of seconds may be over already. */
      if ((await this.#gone(presses)) || (await this.#played())) break;
      if (took < SLOW_START_MS) continue;
      const press = { touch: 'tap', mouse: 'click', keyboard: 'keys', controller: 'buttons' }[way];
      throw new GameFault(
        shown
          ? `"${last}" is still on the screen: the ${press} did not start the game`
          : `the title is still on the screen after ${own.join(' > ')} (${Math.round(share * 100)}% of it changed)`,
      );
    }
    for (const step of presses) if ((await this.hand.shows(step)) === false) this.#marks.push(step);
    if (!this.#marks.length) this.#marks.push(last);
    for (const step of rest) await this.take(step);
    await this.still('started');
    return took;
  }

  /** Whether the title, left alone for this long, is still the title. */
  async waitsForPress(ms: number): Promise<boolean> {
    const first = await this.watch(STAY_MS);
    await this.page.waitForTimeout(ms);
    const button = this.plan.tap!.find((step) => !step.startsWith('type:'))!;
    return (await this.hand.shows(button)) ?? leftTitle(first, await this.watch(STAY_MS)) < STARTED_SHARE;
  }

  /**
   * A game without a title has to be in play at once: its controls take the hero somewhere, which changes far more of
   * the picture than a highlight that moves in a menu, or a place in its state. Nothing on the screen asks to be started.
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
      share = Math.max(share, leftTitle(first, await this.watch(STAY_MS)));
      if (share >= MOVED_SHARE) return void (await this.still('started'));
    }
    if (await stickMovesState(this.page, this.hand, new GameState(this.page, this.item.id)))
      return void (await this.still('started'));
    throw new GameFault(
      `it does not open in play: moving changed ${Math.round(share * 100)}% of the picture and no place of a hero or player in its state went with the stick; declare start.tap if it has a title`,
    );
  }

  /** The control set of the title. */
  titleSet = 'gameplay';

  async reachesPlay(): Promise<void> {
    this.doing('waiting for play after the start');
    let covered = false;
    for (const end = Date.now() + reachMs; Date.now() < end; await this.page.waitForTimeout(500)) {
      if (await this.inPlay()) return;
      covered = await this.hand.covered();
      /* The first round may be over already. */
      if ((await this.#played()) && (await this.titleBack())) return this.again();
    }
    if (await this.#played()) return this.again();
    throw new GameFault(
      covered
        ? 'the declared way ends on a screen of the app, not in play: go on in start.then'
        : `the declared way ends on a screen with the "${await controlSet(this.page)}" controls, not in play: go on in start.then`,
    );
  }
}

async function open(
  item: InputCase,
  server: { url: string },
  browser: Browser,
  reader: Page,
  plan: InputPlan,
  health: Health,
) {
  health.doing = 'opening the game';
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
      await opened.addInitScript(countFrames);
      if (item.way === 'controller')
        await opened.addInitScript(exposeStandardPad, { buttons: [], axes: [], topOnly: item.pad === 'top' });
    },
  });
  await waitForGameShown(page, LOAD_MS);
  await page.waitForTimeout(TITLE_MS);
  return {
    context,
    player: new Player(
      item,
      plan,
      page,
      reader,
      new InputHand(item.way, page, plan, await pointer(item, page), item.pad === 'top'),
      (what) => health.facts.note((health.doing = what)),
      (ms) => (health.awayMs += ms),
    ),
  };
}

const firstLine = (error: unknown): string => (error as Error).message.split('\n')[0]!;

/** Plays the case to its end and gives what it found; throws for everything else than a pass. */
async function playThrough(
  item: InputCase,
  server: { url: string },
  browser: Browser,
  plan: InputPlan,
  health: Health,
  longer: number,
): Promise<string> {
  const opened = Date.now();
  const said: string[] = [];
  /* A page of the same browser reads the pictures: a second browser beside WebKit has crashed it here. */
  const reader = await (await browser.newContext()).newPage();
  const { context, player } = await open(item, server, browser, reader, plan, health);
  await player.still('title');
  const took = await player.start();
  said.push(plan.tap!.length ? `started with ${item.way}` : 'starts by itself');
  await player.reachesPlay();
  /* The minutes a slow host takes to load the game twice and start it are no time in which it could be played. */
  health.awayMs += Date.now() - opened;
  const play = new InputPlay(player, longer * LONGEST_PLAY_MS);
  if (item.way === 'touch' || (item.way === 'mouse' && !plan.ownMouse))
    said.push(`controls: ${await play.controlsShown()}`);
  said.push(await play.each());
  await player.still('played');
  await context.close();
  if (took > STARTED_MS) {
    const idle = await open(item, server, browser, reader, plan, health);
    health.doing = 'watching the title without a press';
    if (!(await idle.player.waitsForPress(took)))
      throw new GameFault('the title goes on by itself, so the press proved nothing');
    await idle.context.close();
  }
  if (item.way === 'touch')
    for (const path of plan.text) {
      const other = await open(item, server, browser, reader, plan, health);
      health.doing = `typing at ${path[0]}`;
      for (const step of path) await other.player.take(step);
      await other.context.close();
      said.push(`typed at ${path[0]}`);
    }
  return said.join('; ');
}

/** Parts that failed only because no press changed the game. */
const unsure = new Set<string>();

async function playCase(
  item: InputCase,
  server: { url: string },
  plan: InputPlan,
  end: number,
  longer = 1,
): Promise<InputResult> {
  const own = () => (item.browser === 'webkit' ? launchWebkit() : launch(software, true, true, [], sandbox));
  const started = await openBrowser(item.browser, own, software ? '' : undefined).catch(
    (error: unknown) => error as Error,
  );
  if (started instanceof Error)
    return { id: item.id, verdict: 'inconclusive', reason: `${item.browser} did not start: ${firstLine(started)}` };
  const { browser, where } = started;
  const health: Health = { crashed: false, doing: 'opening the game', awayMs: 0, facts: new CaseFacts() };
  const lost = () => (health.crashed = true);
  browser.on('disconnected', lost);
  const cut = cutOff(end, caseMs * longer, health);
  try {
    /* What still runs then ends with the browser. */
    const reason = await Promise.race([
      playThrough(item, server, browser, planOn(plan, item), health, longer),
      cut.late,
    ]);
    if (health.crashed || (await pageExceededMemory(browser))) throw new Error('the browser crashed');
    return { id: item.id, verdict: 'pass', reason: where + reason };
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
    const page = browser.contexts().at(-1)?.pages()[0];
    if (error instanceof GameFault && !crashed) {
      await page
        ?.screenshot({ path: resolve(out, `${item.id}-failed.png`), scale: 'css', timeout: screenshotTimeout })
        .catch(() => undefined);
      if (error instanceof NothingMoved) unsure.add(item.id);
      return { id: item.id, verdict: 'fail', reason: where + reason };
    }
    const late = error instanceof OutOfTime && !crashed;
    const facts = late ? `; ${await health.facts.keep(resolve(out, `${item.id}-late`), screenshotTimeout, page)}` : '';
    const load = `load ${loadavg()[0]!.toFixed(0)}`;
    return { id: item.id, verdict: 'inconclusive', reason: `${where}could not play (${load}): ${reason}${facts}` };
  } finally {
    cut.clear();
    browser.off('disconnected', lost);
    await browser.close();
  }
}

endWithParent();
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
const tell = ({ id, verdict, reason }: InputResult, started: number) => {
  console.error(`${id} ${verdict} in ${Math.round((Date.now() - started) / 1000)} s: ${reason}`);
  keep();
};
/** Whoever waits for the host can stop a run as soon as one part did not pass, so the result says which are (#4902). */
const keep = () => writeFileSync(resolve(out, INPUT_CHECK_RESULT), JSON.stringify(markFinal(results, unsure), null, 2));
keep();
if (plan.tap) {
  const server = await serveStatic(web);
  try {
    for (const item of INPUT_CASES) {
      if (only && !only.includes(item.id)) continue;
      const started = Date.now();
      const end = started + caseMs;
      let result = await playCase(item, server, plan, end);
      /* A stalled GPU or a busy host says nothing about the game: once more, in the time that is left. */
      if (result.verdict === 'inconclusive' && Date.now() < end) {
        const { reason } = result;
        result = await playCase(item, server, plan, end);
        if (result.verdict === 'inconclusive' && Date.now() >= end) result.reason += `; the first try: ${reason}`;
      }
      results.push(result);
      tell(result, started);
    }
    const again = (item: InputCase, times: number) => playCase(item, server, plan, Date.now() + times * caseMs, times);
    await playAgain(results, unsure, again, tell);
  } finally {
    await server.close();
  }
} else {
  for (const { id } of INPUT_CASES) results.push({ id, verdict: 'fail', reason: 'not played: no start is declared' });
  keep();
}
