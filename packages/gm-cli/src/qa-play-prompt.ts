/**
 * A game that waits at its own prompt ("A: FIGHT") ignores the stick until the player presses that button. So before
 * the play check calls a stick dead it presses on, as `gm qa inputs` does, and judges the stick once more (#3151).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { changedCells, CELL_PX, HELPS, pressAction, pressCounts, pressOn, type tapGameStep } from '@ogm/gm-verify';
import sharp from 'sharp';

import { judgePlay, type FrameRect, type PlayObservation } from './qa-play-check.js';
import { cancelName } from './qa-play-screens.js';

type Page = Parameters<typeof tapGameStep>[0];
type Grid = Parameters<typeof changedCells>[0][number];

const BUTTONS = 'button[data-action]:visible:not([aria-disabled="true"])';
const STAY_MS = 1_000;
/** About as long as a press and the wait after it take. */
const PRESS_MS = 600;
const TAP_MS = 5_000;
/** What pushing the stick right and left takes. */
const FOLLOW_MS = 6_000;
/** Presses until the stick is followed: a hero who dies meanwhile gets a new life a few cards later. */
const LIVES = 10;
/** So often the check presses on and tries the stick again: a story has more pages than one round turns. */
const ROUNDS = 4;

/** Average brightness of every small square of a shot, as the input check sees it; under OGM's own controls none. */
async function grid(png: Buffer, exclude: readonly FrameRect[]): Promise<Grid> {
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  const covered = (left: number, top: number) =>
    exclude.some(
      (rect) =>
        left < (rect.left + rect.width) * width &&
        left + CELL_PX > rect.left * width &&
        top < (rect.top + rect.height) * height &&
        top + CELL_PX > rect.top * height,
    );
  const cells: number[] = [];
  for (let top = 0; top < height; top += CELL_PX)
    for (let left = 0; left < width; left += CELL_PX) {
      const [right, bottom] = [Math.min(width, left + CELL_PX), Math.min(height, top + CELL_PX)];
      let sum = 0;
      for (let y = top; y < bottom; y += 1)
        for (let x = left; x < right; x += 1) {
          const at = (y * width + x) * channels;
          sum += 0.2126 * data[at]! + 0.7152 * data[at + 1]! + 0.0722 * data[at + 2]!;
        }
      cells.push(covered(left, top) ? Number.NaN : sum / ((right - left) * (bottom - top)));
    }
  return cells;
}

type Game = {
  page: Page;
  shot(): Promise<Buffer>;
  /** OGM's own controls in the shot (see `ownControls`). */
  exclude(): Promise<readonly FrameRect[]>;
  /** The move stick is still on the screen. */
  inPlay(): Promise<boolean>;
  /** The game reports a state `follows` can read. */
  reportsFields(): Promise<boolean>;
  /** The game's own state follows the stick, tried at once and without an idle look first. */
  follows(): Promise<boolean>;
  /** Time is left to press on and to try the stick again. */
  hasTime(spareMs?: number): boolean;
  progress(line: string): void;
  /** The files a try of the stick writes. */
  stills: string[];
};

async function watch({ page, shot, exclude }: Game, ms: number): Promise<Grid[]> {
  const own = await exclude();
  const shots: Buffer[] = [];
  const until = Date.now() + ms;
  do {
    if (shots.length) await page.waitForTimeout(150);
    shots.push(await shot());
  } while (Date.now() < until);
  return Promise.all(shots.map((png) => grid(png, own)));
}

/** The on-screen buttons a prompt may name. One for help opens a screen of its own. */
const buttonsOf = async (page: Page): Promise<string[]> => {
  const shown = await page
    .locator(BUTTONS)
    .evaluateAll((buttons) => buttons.map((button) => button.getAttribute('data-action')!));
  return [...new Set(shown)].filter((name) => !HELPS.test(name));
};

async function press({ page, inPlay }: Game, name: string): Promise<boolean> {
  try {
    await pressAction(page, name, TAP_MS);
  } catch (error) {
    if (error instanceof Error && error.name === 'TimeoutError') return false;
    throw error;
  }
  return inPlay();
}

type Pressed = { name: string; idle: Grid[]; first: Grid[] };

/** Presses the buttons one after another until one goes on in the game: neither nothing, nor a screen it opens. */
async function goOn(game: Game): Promise<Pressed | undefined> {
  const { page } = game;
  const before = await watch(game, STAY_MS);
  await page.waitForTimeout(PRESS_MS);
  const after = await watch(game, STAY_MS);
  const waited = changedCells(before, after);
  const idle = [...before, ...after];
  for (const name of await buttonsOf(page)) {
    if (!game.hasTime()) return undefined;
    if (!(await press(game, name))) {
      if (await game.inPlay()) continue;
      return undefined;
    }
    await page.waitForTimeout(300);
    const first = await watch(game, STAY_MS);
    if (!pressCounts(changedCells(idle, first), waited)) continue;
    const button = {
      name,
      press: () => press(game, name),
      wait: (ms: number) => page.waitForTimeout(ms),
      watch: (ms: number) => watch(game, ms),
      inPlay: game.inPlay,
      pressMs: PRESS_MS,
    };
    const what = await pressOn(button, idle, first, STAY_MS);
    game.progress(`"${name}" at a possible prompt: ${what ?? 'left play'}`);
    if (what === 'closed') continue;
    /* The game stands still behind a screen that is still open. */
    return what && what !== 'froze' ? { name, idle, first } : undefined;
  }
  return undefined;
}

/**
 * Presses on and pushes the stick at once. `goOn` looks at the game for many seconds first, and in some games a hero
 * who stands still that long is dead (#4988).
 */
async function followedAtOnce(game: Game): Promise<string | undefined> {
  if (!(await game.reportsFields())) return undefined;
  for (let round = 0; round < LIVES && game.hasTime(FOLLOW_MS); round += 1) {
    await cancelName(game.page, TAP_MS);
    const idle = await watch(game, 0);
    let answered: string | undefined;
    for (const name of await buttonsOf(game.page)) {
      if (!(await press(game, name))) continue;
      await game.page.waitForTimeout(300);
      if (!pressCounts(changedCells(idle, await watch(game, 0)), 0)) continue;
      answered = name;
      break;
    }
    if (answered && (await game.follows())) return answered;
    /* Between two lives the screen fades and takes no button. */
    if (!answered) await game.page.waitForTimeout(STAY_MS);
  }
  return undefined;
}

/**
 * Whether what the button changed goes away again with some button: then it was a menu, and the stick only moved its
 * highlight. A prompt that was answered does not come back.
 */
async function wasMenu(game: Game, { idle, first }: Pressed): Promise<boolean> {
  const half = changedCells(idle, first) / 2;
  for (const name of await buttonsOf(game.page)) {
    if (!(await press(game, name))) continue;
    await game.page.waitForTimeout(300);
    if (changedCells(idle, await watch(game, 0)) < half) return true;
  }
  return false;
}

/** How the stick did, by the check's own verdict. */
function stickOf(observation: PlayObservation, requireInputEvidence: boolean): 'moves' | 'dead' | 'open' {
  const { failures, unverifiedInput } = judgePlay(observation, [], { requireInputEvidence });
  if (failures.some((line) => line.startsWith('one stick '))) return 'dead';
  return unverifiedInput || failures.some((line) => line.startsWith('inconclusive: ')) ? 'open' : 'moves';
}

/**
 * Where the stick did nothing: presses on in the game's own prompt and tries the stick again. `observation` takes the
 * new try only when the stick then moves the game, so a dead stick stays the failure it was.
 */
export async function pressOnBeforeVerdict(
  game: Game,
  observation: PlayObservation,
  requireInputEvidence: boolean,
  tryStick: () => Promise<void>,
): Promise<void> {
  if (stickOf(observation, requireInputEvidence) !== 'dead') return;
  const steps = observation.steps ?? [];
  const dead = { ...observation, steps: [...steps] };
  const stills = game.stills.map((path) => ({ path, png: readFileSync(path) }));
  try {
    const followed = await followedAtOnce(game);
    if (followed) {
      steps.push(`press "${followed}" in the game's prompt`, 'stick right and left');
      observation.followed = true;
      return;
    }
    let opened: Pressed | undefined;
    for (let round = 0; round < ROUNDS && game.hasTime(); round += 1) {
      const pressed = await goOn(game);
      if (!pressed || !game.hasTime()) break;
      opened ??= pressed;
      steps.push(`press "${pressed.name}" in the game's prompt`);
      await tryStick();
      if (stickOf(observation, requireInputEvidence) !== 'moves') continue;
      if (!(await wasMenu(game, opened))) return;
      break;
    }
  } catch (error) {
    /* A browser that is gone stops the check at its next step. */
    game.progress(`pressing on stopped: ${error instanceof Error ? error.message.split('\n')[0] : String(error)}`);
  }
  /* The memory peaks are of the whole play. */
  const { peakJsHeapBytes, peakDecodedImageBytes } = observation;
  Object.assign(observation, dead, { peakJsHeapBytes, peakDecodedImageBytes });
  for (const { path, png } of stills) writeFileSync(path, png);
}
