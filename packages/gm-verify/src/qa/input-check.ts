/**
 * The pure half of `gm qa inputs` (#4531): the ways of playing every release has to pass, what a manifest says about
 * them, and the verdict. The API signs what the runner found, so a change of the ways is a new version.
 */
import { availableParallelism, loadavg } from 'node:os';

import { gameInputSchema, gameStartSchema } from '@ogm/contracts/game';
import { askedControls, HOST_BUTTONS, type HostButton } from '@ogm/contracts/input';

export const INPUT_CHECK_VERSION = 3;

/** Above this load per core a check tells more about the host than about the game, and slows what else runs there. */
const BUSY_PER_CORE = 1.5;
/** Why no check should start on this host now, or undefined. */
export function hostTooBusy(load = loadavg()[0] ?? 0, cores = availableParallelism()): string | undefined {
  const limit = BUSY_PER_CORE * cores;
  return load > limit
    ? `the host is busy: load ${load.toFixed(0)}, a check starts below ${limit.toFixed(0)}`
    : undefined;
}
export const INPUT_CHECK_RESULT = 'inputs.json';

export type InputWay = 'touch' | 'mouse' | 'keyboard' | 'controller';
/** `pad: 'top'`: only the app sees the controller, as in a browser that hides it from frames; else every frame does, as Chrome. */
export type InputCase = {
  id: string;
  way: InputWay;
  browser: 'webkit' | 'chromium';
  width: number;
  height: number;
  pad?: 'top';
};

/** What the manifest alone shows: a start, and an on-screen control for every action. */
export const DECLARED = 'declared';

export const INPUT_CASES: readonly InputCase[] = [
  { id: 'touch-tablet-webkit', way: 'touch', browser: 'webkit', width: 1180, height: 820 },
  { id: 'touch-tablet-chromium', way: 'touch', browser: 'chromium', width: 1180, height: 820 },
  { id: 'touch-phone-webkit', way: 'touch', browser: 'webkit', width: 390, height: 844 },
  { id: 'touch-phone-chromium', way: 'touch', browser: 'chromium', width: 390, height: 844 },
  { id: 'mouse', way: 'mouse', browser: 'chromium', width: 1440, height: 900 },
  { id: 'keyboard', way: 'keyboard', browser: 'chromium', width: 1440, height: 900 },
  { id: 'controller', way: 'controller', browser: 'chromium', width: 1440, height: 900 },
  /* A press can come twice where both see the pad, and get lost where only the app does. */
  { id: 'controller-top', way: 'controller', browser: 'chromium', width: 1440, height: 900, pad: 'top' },
];

/** Every id a report must hold, once. */
export const INPUT_CASE_IDS: readonly string[] = [DECLARED, ...INPUT_CASES.map(({ id }) => id)];

/** `inconclusive`: the host could not play it, which proves nothing about the game. */
export type InputResult = { id: string; verdict: 'pass' | 'fail' | 'inconclusive'; reason: string };

/** Passed only when every way of playing passed: a missing, doubled or unknown one is no pass. */
export function inputVerdict(results: readonly InputResult[]): InputResult['verdict'] {
  if (results.some(({ verdict }) => verdict === 'fail')) return 'fail';
  const complete =
    results.length === INPUT_CASE_IDS.length &&
    INPUT_CASE_IDS.every((id) => results.some((result) => result.id === id && result.verdict === 'pass'));
  return complete ? 'pass' : 'inconclusive';
}

type ControlSets = NonNullable<ReturnType<typeof gameInputSchema.parse>['controls']>;
export type InputPlan = {
  /** What is wrong with the declaration, in words for whoever fixes the manifest. */
  problems: string[];
  /** From the title to a started game, on the game's own picture. Undefined when the game does not say. */
  tap?: string[];
  /** From there into play. */
  then: string[];
  keys: string[];
  pad: string[];
  sets: ControlSets;
  /** What a player does, and with what kind of control. */
  actions: ReturnType<typeof gameInputSchema.parse>['actions'];
  /** Controls that do nothing at a declared moment, by action or way of a stick. */
  doesNothing: NonNullable<ReturnType<typeof gameInputSchema.parse>['doesNothing']>;
  /** The fields of the game's state that a control may change, by the same names. */
  changes: Record<string, string[]>;
  /** What changes where the app puts the actions on a controller: the maps of an imported game, and its Start button. */
  padMaps: { external?: Record<string, Record<string, unknown>>; pause?: string; portable?: Record<string, string> };
  /** The game plays with the mouse itself, so the app never shows its on-screen controls to one (`takesMouse` in the host). */
  ownMouse: boolean;
  bindings: Record<string, string>;
  /** Action, and the on-screen action that does the same. For the report, since only a person can judge them. */
  shortcuts: [string, string][];
  /** Paths to other screens where the game asks for text. */
  text: string[][];
};

/** In `inputs.shortcuts`: the same thing is on the game's own picture, to be tapped, or it is the app's menu button. */
const ELSEWHERE = ['tap', 'host:menu'];
const steps = (path: string) => path.split('>').map((step) => step.trim());
const DIRECTIONS = ['up', 'down', 'left', 'right'];

/** The actions with an on-screen control in at least one set, or another way for a finger. */
function onScreen(sets: ControlSets): Set<string> {
  const covered = new Set<string>();
  for (const set of Object.values(sets)) {
    for (const name of [set.stick, set.secondStick]) if (name) covered.add(name);
    if (set.stick) for (const direction of DIRECTIONS) covered.add(direction);
    if (set.secondStickTap) covered.add(set.secondStickTap);
    for (const button of set.buttons) {
      covered.add(button.action);
      if (button.dragStick) covered.add(button.dragStick);
    }
    for (const action of Object.values(set.pointer ?? {})) if (typeof action === 'string') covered.add(action);
  }
  return covered;
}

type LooseManifest = {
  start?: unknown;
  modes?: { tap?: string }[];
  playArea?: false | { tap?: string; directToPlay?: boolean };
  screens?: { tap: string }[];
  inputs?: unknown;
  controlBindings?: Record<string, string>;
  portable?: { pad?: InputPlan['padMaps']['portable'] };
};

/** Reads a built `manifest.json`. Whatever it leaves out is a problem, never a check that is skipped. */
export function planInputCheck(manifest: LooseManifest): InputPlan {
  const problems: string[] = [];
  const plan: InputPlan = {
    problems,
    then: [],
    keys: [],
    pad: [],
    sets: {},
    actions: {},
    doesNothing: {},
    changes: {},
    padMaps: {},
    ownMouse: false,
    bindings: {},
    shortcuts: [],
    text: [],
  };
  readStart(manifest, plan);

  const inputs = gameInputSchema.safeParse(manifest.inputs);
  if (!inputs.success) problems.push('inputs: not valid; run gm check controls');
  const { actions = {}, controls = {}, shortcuts = {}, doesNothing = {}, changes = {} } = inputs.data ?? {};
  Object.assign(plan, { sets: controls, actions, doesNothing, changes, padMaps: padMaps(manifest, inputs.data) });
  plan.ownMouse =
    inputs.data?.mouse === 'game' || Object.values(controls).some((set) => 'kind' in set && set.kind === 'pointer');
  if (!controls.gameplay) problems.push('inputs.controls has no gameplay set');
  if (!Object.values(controls).some((set) => set.stick || set.secondStick || set.buttons.length))
    problems.push('inputs.controls draws no on-screen control');
  /* What only a sideways screen shows is missing on a phone held upright. */
  const covered = onScreen(askedControls(controls));
  plan.shortcuts = Object.entries(shortcuts).filter(([action]) => actions[action]);
  const stands = (action: string) =>
    covered.has(action) || ELSEWHERE.includes(shortcuts[action] ?? '') || covered.has(shortcuts[action] ?? '');
  const missing = Object.keys(actions).filter((action) => !stands(action));
  if (missing.length)
    problems.push(
      `no on-screen control for ${missing.join(', ')}: add each to a control set, or say in inputs.shortcuts what does the same: another action, "tap" for something on the picture, or "host:menu"`,
    );
  const steps = (then = '') => (then ? then.split('>').map((step) => step.trim().replace('host:', '')) : []);
  const unknown = Object.entries(doesNothing)
    .flatMap(([name, { then }]) => [name, ...steps(then)])
    .filter((name) => !isControl(name, actions));
  if (unknown.length) problems.push(`inputs.doesNothing names no control: ${unknown.join(', ')}`);
  const strange = Object.keys(changes).filter((name) => !isControl(name, actions));
  if (strange.length) problems.push(`inputs.changes names no control: ${strange.join(', ')}`);
  if (!Object.keys(actions).length) problems.push('inputs.actions names nothing that a player does');

  plan.bindings = manifest.controlBindings ?? {};
  if (!Object.keys(plan.bindings).length) problems.push('controlBindings names no key');
  plan.text = (manifest.screens ?? []).map(({ tap }) => steps(tap)).filter((path) => path.some(isText));
  return plan;
}

/** The plan for one way of playing, with the control sets as its screen draws them. A controller keeps the upright ones. */
export function planOn(plan: InputPlan, { way, width, height }: InputCase): InputPlan {
  const drawn = way === 'touch' || way === 'mouse';
  return { ...plan, sets: askedControls(plan.sets, drawn && width > height) };
}

function padMaps({ portable }: LooseManifest, inputs: Record<string, unknown> = {}): InputPlan['padMaps'] {
  const { externalGamepadMappings: external, externalPauseAction: pause } = inputs;
  return {
    ...(external && typeof external === 'object' ? { external: external as InputPlan['padMaps']['external'] } : {}),
    ...(typeof pause === 'string' ? { pause } : {}),
    ...(portable?.pad ? { portable: portable.pad } : {}),
  };
}

/** A button by its action, or one way of a stick. */
function isControl(name: string, actions: InputPlan['actions']): boolean {
  const [, stick, way] = /^(.+)\.(\w+)$/u.exec(name) ?? [];
  return actions[name] === 'button' || (actions[stick ?? ''] === 'stick' && DIRECTIONS.includes(way!));
}

const isText = (step: string) => step.startsWith('type:');

function readStart(manifest: LooseManifest, plan: InputPlan): void {
  const { problems } = plan;
  const legacy = manifest.modes?.find(({ tap }) => tap)?.tap ?? (manifest.playArea || undefined)?.tap;
  const direct = (manifest.playArea || undefined)?.directToPlay === true;
  if (manifest.start === undefined && direct) {
    /* `modes` are chosen somewhere, so such a game has a title. */
    if (legacy || manifest.modes?.length) problems.push('playArea.directToPlay contradicts the declared way into play');
    plan.tap = [];
    return;
  }
  const declared = manifest.start ?? (legacy === undefined ? undefined : { tap: legacy });
  if (declared === undefined) {
    problems.push('the manifest does not say how the game starts: declare start.tap');
    return;
  }
  const parsed = gameStartSchema.safeParse(declared);
  if (!parsed.success) {
    problems.push(`start: ${parsed.error.issues[0]?.message ?? 'not valid'}`);
    return;
  }
  plan.tap = steps(parsed.data.tap);
  if (plan.tap.every((step) => isText(step) || step === 'host:done'))
    problems.push("start.tap never presses the game's own start button");
  if (parsed.data.then) plan.then = steps(parsed.data.then);
  if (parsed.data.keys) plan.keys = steps(parsed.data.keys);
  if (parsed.data.pad) {
    plan.pad = steps(parsed.data.pad);
    const unknown = plan.pad.filter((step) => !isText(step) && !HOST_BUTTONS.includes(step as HostButton));
    if (unknown.length) problems.push(`start.pad: ${unknown.join(', ')} is no button (${HOST_BUTTONS.join(', ')})`);
  }
}

/** The start without a pointer: as declared, or the confirm key or button for each press. */
export function blindSteps(plan: InputPlan, way: 'keyboard' | 'controller'): string[] {
  const declared = way === 'keyboard' ? plan.keys : plan.pad;
  if (declared.length) return declared;
  const confirm = way === 'keyboard' ? 'Enter' : 'south';
  /* Enter and Start take a typed text, so `host:done` has a press of its own. */
  const done = way === 'keyboard' ? 'Enter' : 'start';
  return (plan.tap ?? []).map((step) => (isText(step) ? step : step === 'host:done' ? done : confirm));
}

const MENU_SET = /menu|title|select|option|setting|pause|result|info|nam(?:e|ing)|dialog|difficulty|^none$/iu;

/**
 * Whether a screen with this control set is play. A new game often asks for a difficulty or a name first, with the
 * title's own controls or with a set named for it, and moving a highlight there is not playing.
 */
export const isPlay = (set: string, title: string): boolean =>
  /gameplay/iu.test(set) || (set !== title && !MENU_SET.test(set));

/** Average brightness per cell of the picture (see `reach.ts`). */
type Grid = readonly number[];
/** So much of the picture has to be another one once the game started: a moved highlight or a pressed look is not. */
export const STARTED_SHARE = 0.1;

/**
 * Whether a press changed the picture, `pressed` cells of it, and not the game by itself: a wait of the same length
 * without a press changed `waited`. In a living scene enemies walk and light flickers all the time.
 */
export const pressCounts = (pressed: number, waited: number): boolean => pressed >= 8 && pressed > 2 * waited + 8;
/** So many presses have to count, since a creature may just run past during one of them. */
export const PRESSES = 2;

/** Share of the picture that left what the title looked like, in every later frame. */
export function leftTitle(title: readonly Grid[], after: readonly Grid[]): number {
  if (!title.length || !after.length || !title[0]!.length) return 0;
  let cells = 0;
  for (const cell of title[0]!.keys()) {
    const seen = title.map((grid) => grid[cell]!);
    const [low, high] = [Math.min(...seen) - 8, Math.max(...seen) + 8];
    if (after.every((grid) => grid[cell]! < low || grid[cell]! > high)) cells += 1;
  }
  return cells / title[0]!.length;
}
