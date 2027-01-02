import type { FeelSummary, PacingSummary } from '../probe-trace.js';
/** The pure half of `gm qa playtest`: the seeded bot's moves and the verdict, kept out of the browser runner. */
import { REVIEW_VIEWPORTS, VIEWPORTS } from '@ogm/contracts';
import { askedControls } from '@ogm/contracts/input';

/** The four touch sizes every playtest covers: phone and tablet, portrait and landscape. */
export const PLAYTEST_SIZES = REVIEW_VIEWPORTS.map((id) => [VIEWPORTS[id].width, VIEWPORTS[id].height] as const);

export const PLAYTEST_RESULT = 'playtest.json';
export const PLAYTEST_BASELINE_SEED = 1;

/** Actions a random player must not press mid-run: they leave the match instead of playing it. */
const LEAVING = /^(back|confirm|pause|menu|quit|exit|cancel)\b/i;

export type BotKey = { key: string; action: string; drop: boolean };

/** The keys a player may press during play, from the manifest's `controlBindings`. */
export function botKeys(bindings: Record<string, string> | undefined): BotKey[] {
  return Object.entries(bindings ?? {})
    .filter(([, action]) => !LEAVING.test(action))
    .map(([key, action]) => ({ key, action, drop: /drop/i.test(action) }))
    .sort((a, b) => a.key.localeCompare(b.key));
}

/** mulberry32: the same seed always gives the same run, so a failure replays. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The on-screen controls a game declares for play (`inputs.controls`), which the host draws on a phone: the movement
 * stick, a second (aim) stick, the action a tap on that second stick fires, and the buttons.
 */
export type BotControls = { stick?: string; secondStick?: string; secondStickTap?: string; buttons: string[] };

type ControlSet = {
  stick?: string;
  secondStick?: string;
  secondStickTap?: string;
  secondStickMode?: string;
  buttons?: { action: string }[];
  landscape?: string;
};

/**
 * The sticks and buttons the bot may touch, from the manifest's `inputs`: the `gameplay` control set when it declares a
 * playable control, else the first set that does. Buttons that leave the match are left out, like keys; a tap on the
 * second stick counts only on a floating stick, the one the host fires taps from. `landscape`: on a sideways screen.
 */
export function botControls(
  inputs: { actions?: Record<string, string>; controls?: Record<string, ControlSet> } | undefined,
  landscape = false,
): BotControls | undefined {
  const sets = askedControls(inputs?.controls ?? {}, landscape);
  const kind = (action: string | undefined, want: string) =>
    action && inputs?.actions?.[action] === want && !LEAVING.test(action) ? action : undefined;
  const read = (set: ControlSet): BotControls | undefined => {
    const stick = kind(set.stick, 'stick');
    const secondStick = kind(set.secondStick, 'stick');
    const tap = secondStick && set.secondStickMode === 'floating' ? kind(set.secondStickTap, 'button') : undefined;
    const buttons = (set.buttons ?? []).map((button) => button.action).filter((action) => kind(action, 'button'));
    if (!stick && !secondStick && !buttons.length) return undefined;
    return {
      ...(stick ? { stick } : {}),
      ...(secondStick ? { secondStick } : {}),
      ...(tap ? { secondStickTap: tap } : {}),
      buttons,
    };
  };
  const ordered = [...(sets.gameplay ? [sets.gameplay] : []), ...Object.values(sets)];
  for (const set of ordered) {
    const controls = read(set);
    if (controls) return controls;
  }
  return undefined;
}

export type BotPlan = {
  keys: BotKey[];
  /** A game with no key bindings: the on-screen stick and buttons it declares, which the bot touches instead. */
  controls?: BotControls;
  /** What replaces `controls` on a sideways screen, for a game that has other controls there; null for none. */
  sideways?: BotControls | null;
};

/** The controls the bot plays on a screen of this size. */
export function controlsAt(plan: Omit<BotPlan, 'keys'>, width: number, height: number): BotControls | undefined {
  return plan.sideways === undefined || width <= height ? plan.controls : (plan.sideways ?? undefined);
}

/** The action moves the declared controls allow: a tap on the second stick, then each button. */
export function controlActions(controls: BotControls): Extract<BotMove, { kind: 'stick-tap' | 'button' }>[] {
  return [
    ...(controls.secondStick && controls.secondStickTap
      ? [{ kind: 'stick-tap' as const, stick: controls.secondStick, action: controls.secondStickTap }]
      : []),
    ...controls.buttons.map((action) => ({ kind: 'button' as const, action })),
  ];
}

/** Names of the controls a bot plays, for the run's note: `move stick, attack (tap aim stick), block`. */
export function controlNames(controls: BotControls): string[] {
  return [
    ...(controls.stick ? [`${controls.stick} stick`] : []),
    ...(controls.secondStick ? [`${controls.secondStick} stick`] : []),
    ...(controls.secondStickTap ? [`${controls.secondStickTap} (tap ${controls.secondStick} stick)`] : []),
    ...controls.buttons,
  ];
}

export type BotMove =
  | { kind: 'key'; key: string }
  | { kind: 'tap'; x: number; y: number }
  /** Push a stick in a direction (unit vector, screen axes) and hold it. */
  | { kind: 'stick'; stick: string; dx: number; dy: number }
  /** A short tap on a stick: fires the stick's tap action (`secondStickTap`). */
  | { kind: 'stick-tap'; stick: string; action: string }
  | { kind: 'button'; action: string };

/** One stick push or one action (a button, or a tap on the second stick) from the declared controls. */
function controlMove(controls: BotControls, index: number, random: () => number): BotMove {
  const actions: BotMove[] = controlActions(controls);
  const sticks = [controls.stick, controls.secondStick].filter((stick): stick is string => !!stick);
  if (actions.length && (!sticks.length || index % 3 === 2)) return actions[Math.floor(random() * actions.length)]!;
  /* The movement stick does most of the pushing; an aim stick gets every fourth push. */
  const stick = sticks.length > 1 && random() < 0.25 ? sticks[1]! : sticks[0]!;
  const angle = (Math.floor(random() * 8) * Math.PI) / 4;
  const round = (value: number) => Math.round(value * 1000) / 1000;
  return { kind: 'stick', stick, dx: round(Math.cos(angle)), dy: round(Math.sin(angle)) };
}

/**
 * `count` moves: random legal keys with every fourth a drop, so pieces actually land and stack. A game with no key
 * bindings but declared on-screen controls gets stick pushes in eight directions with every third move an action
 * (attack, block...). A game with neither gets taps at random points of its board (fractions of the board rect).
 */
export function botMoves(keys: BotKey[], seed: number, count: number, controls?: BotControls): BotMove[] {
  const random = seededRandom(seed);
  const drops = keys.filter((key) => key.drop);
  const moves: BotMove[] = [];
  for (let index = 0; index < count; index++) {
    if (!keys.length && controls) moves.push(controlMove(controls, index, random));
    else if (!keys.length) moves.push({ kind: 'tap', x: random(), y: random() });
    else {
      const pool = drops.length && index % 4 === 3 ? drops : keys;
      moves.push({ kind: 'key', key: pool[Math.floor(random() * pool.length)]!.key });
    }
  }
  return moves;
}

export type PlaytestRun = {
  mode: string;
  viewport: string;
  bot: 'candidate' | 'baseline';
  seed: number;
  baselineComparison?: { seed: number; verdict: 'same' | 'improved' | 'regressed'; differences: string[] };
  /** Each a reason the run fails, first seen first. */
  failures: string[];
  /** Highest game-declared score/progress probes observed during play, when exposed. */
  metrics?: Record<string, number>;
  /** What the run could not check, reported but not failed. */
  unchecked: string[];
  /** On-screen controls the bot touched, and how often (`move stick: 24`), for a game played through its controls. */
  played?: Record<string, number>;
  still?: string;
  clip?: string;
  /** `--probe feel`: hit-stop windows and input latency read from the game's probes() during real play. */
  feel?: FeelSummary;
  /** `--probe feel`: deaths per attempt and time between rewards from the same samples. */
  pacing?: PacingSummary;
};

/** Compare a selected deterministic run with the fixed seed-1 reference bot for the same mode and viewport. */
export function comparePlaytestBaseline(
  candidate: Pick<PlaytestRun, 'failures' | 'metrics'>,
  baseline: Pick<PlaytestRun, 'failures' | 'metrics'>,
): NonNullable<PlaytestRun['baselineComparison']> {
  const candidateFailures = new Set(candidate.failures);
  const baselineFailures = new Set(baseline.failures);
  const differences = [
    ...[...candidateFailures].filter((failure) => !baselineFailures.has(failure)).map((failure) => `new: ${failure}`),
    ...[...baselineFailures]
      .filter((failure) => !candidateFailures.has(failure))
      .map((failure) => `cleared: ${failure}`),
  ];
  for (const [name, value] of Object.entries(candidate.metrics ?? {})) {
    const baselineValue = baseline.metrics?.[name];
    if (baselineValue !== undefined && value < baselineValue)
      differences.push(`lower ${name}: ${value} vs baseline ${baselineValue}`);
  }
  return {
    seed: PLAYTEST_BASELINE_SEED,
    verdict: differences.some((difference) => difference.startsWith('new:') || difference.startsWith('lower '))
      ? 'regressed'
      : differences.length
        ? 'improved'
        : 'same',
    differences,
  };
}

export type PlaytestSample = {
  boards: number;
  selectable: string[];
  callout: boolean;
  invariants: { name: string; ok: boolean; detail?: string }[] | null | 'absent';
  /** The play-area inspector's error: a HUD element over the board, or the board clipped. */
  playArea?: string;
};

/**
 * Turns one in-play sample into failure and unchecked lines. `board: false` (the manifest's `playArea: false`) skips
 * the board checks; `'optional'` (a game the bot plays through its on-screen controls, not by tapping a board) checks
 * a board only when the game marks one.
 */
export function judgeSample(
  sample: PlaytestSample,
  options: { board: boolean | 'optional' } = { board: true },
): { failures: string[]; unchecked: string[] } {
  const failures: string[] = [];
  const unchecked: string[] = [];
  if (!options.board) unchecked.push('board: the game has no play area (playArea: false)');
  else if (options.board === 'optional' && sample.boards === 0)
    unchecked.push('board: the game marks no [data-gm-play-area]; the bot played its on-screen controls');
  else if (sample.boards !== 1)
    failures.push(sample.boards === 0 ? 'no board on screen' : `${sample.boards} boards on screen, expected one`);
  if (options.board && sample.playArea) failures.push(`board: ${sample.playArea}`);
  if (sample.selectable.length)
    failures.push(`long press selects text: ${sample.selectable.map((text) => JSON.stringify(text)).join(', ')}`);
  if (!sample.callout) failures.push('no -webkit-touch-callout:none on the page');
  if (sample.invariants === 'absent') unchecked.push('game state: the game build has no gm.qa (SDK older than #866)');
  else if (sample.invariants === null) unchecked.push('game state: the game implements no qa.invariants()');
  else
    for (const item of sample.invariants)
      if (!item.ok) failures.push(`game state: ${item.name}${item.detail ? ` (${item.detail})` : ''}`);
  return { failures, unchecked };
}

/** Adds lines a run has not reported yet, so a defect seen every second is one line, not sixty. */
export function addOnce(lines: string[], next: string[]): void {
  for (const line of next) if (!lines.includes(line)) lines.push(line);
}
