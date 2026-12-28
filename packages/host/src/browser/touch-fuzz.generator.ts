export type LayoutName = 'pairs' | 'diamond' | 'dpad';
export type ButtonName = 'jump' | 'use' | 'run' | 'attack';
export type Orientation = 'portrait' | 'landscape';

export const LAYOUTS: readonly LayoutName[] = ['pairs', 'diamond', 'dpad'];
export const BUTTONS: readonly ButtonName[] = ['jump', 'use', 'run', 'attack'];
const SAME_CLUSTER: Record<LayoutName, Record<ButtonName, readonly ButtonName[]>> = {
  pairs: { jump: ['use'], use: ['jump'], run: ['attack'], attack: ['run'] },
  diamond: {
    jump: ['use', 'run', 'attack'],
    use: ['jump', 'run', 'attack'],
    run: ['jump', 'use', 'attack'],
    attack: ['jump', 'use', 'run'],
  },
  dpad: {
    jump: ['use', 'run', 'attack'],
    use: ['jump', 'run', 'attack'],
    run: ['jump', 'use', 'attack'],
    attack: ['jump', 'use', 'run'],
  },
};

export type FuzzStep =
  | { kind: 'down-button'; finger: number; button: ButtonName }
  | { kind: 'down-beside'; finger: number; button: ButtonName; side: number }
  | { kind: 'down-control'; finger: number; angle: number }
  | { kind: 'slide-button'; finger: number; button: ButtonName }
  | { kind: 'move-control'; finger: number; angle: number }
  | { kind: 'move-outside'; finger: number }
  | { kind: 'lift'; finger: number; delivery: 'captured' | 'origin' }
  | { kind: 'lift-outside'; finger: number; delivery: 'outside' | 'origin' }
  | { kind: 'cancel'; finger: number }
  | { kind: 'lost-lift'; finger: number; mode: 'touchend-only' | 'silent' }
  | { kind: 'turn' }
  | { kind: 'menu-open' }
  | { kind: 'menu-close' }
  | { kind: 'background' }
  | { kind: 'redraw'; mode: 'areas' | 'controls' }
  | { kind: 'tap-empty' };

export interface FuzzSequence {
  seed: number;
  layout: LayoutName;
  orientation: Orientation;
  steps: FuzzStep[];
}

interface Rng {
  next(): number;
  int(max: number): number;
  pick<T>(items: readonly T[]): T;
  chance(probability: number): boolean;
}

function createRng(seed: number): Rng {
  let state = seed >>> 0 || 1;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (max) => Math.floor(next() * max),
    pick: (items) => items[Math.floor(next() * items.length)]!,
    chance: (probability) => next() < probability,
  };
}

interface GenState {
  active: Map<number, 'button' | 'control'>;
  heldButton: Map<number, ButtonName>;
  menuOpen: boolean;
  silentLost: boolean;
}

function pickDownStep(rng: Rng, layout: LayoutName, finger: number, state: GenState): FuzzStep {
  const hasControl = layout !== 'pairs';
  const controlBusy = [...state.active.values()].includes('control');
  if (hasControl && !controlBusy && rng.chance(0.24)) {
    state.active.set(finger, 'control');
    return { kind: 'down-control', finger, angle: rng.int(8) * 45 };
  }
  const freeButtons = BUTTONS.filter((button) => ![...state.heldButton.values()].includes(button));
  const button = freeButtons.length > 0 && rng.chance(0.85) ? rng.pick(freeButtons) : rng.pick(BUTTONS);
  state.active.set(finger, 'button');
  state.heldButton.set(finger, button);
  if (rng.chance(0.48)) return { kind: 'down-beside', finger, button, side: rng.int(4) };
  return { kind: 'down-button', finger, button };
}

function pickActiveStep(rng: Rng, layout: LayoutName, state: GenState): FuzzStep {
  const finger = rng.pick([...state.active.keys()]);
  const role = state.active.get(finger)!;
  const roll = rng.next();
  if (role === 'button' && roll < 0.28) {
    const current = state.heldButton.get(finger)!;
    const same = SAME_CLUSTER[layout][current];
    const target = rng.chance(0.85) ? rng.pick(same) : rng.pick(BUTTONS);
    if (same.includes(target)) state.heldButton.set(finger, target);
    return { kind: 'slide-button', finger, button: target };
  }
  if (role === 'control' && roll < 0.32) return { kind: 'move-control', finger, angle: rng.int(8) * 45 };
  if (roll < 0.42) return { kind: 'move-outside', finger };
  state.active.delete(finger);
  state.heldButton.delete(finger);
  if (roll < 0.62) return { kind: 'lift', finger, delivery: rng.chance(0.5) ? 'origin' : 'captured' };
  if (roll < 0.78) return { kind: 'lift-outside', finger, delivery: rng.chance(0.5) ? 'origin' : 'outside' };
  if (roll < 0.89) return { kind: 'cancel', finger };
  const mode = rng.chance(0.5) ? 'touchend-only' : 'silent';
  if (mode === 'silent') state.silentLost = true;
  else if (state.active.size === 0) state.silentLost = false;
  return { kind: 'lost-lift', finger, mode };
}

function pickEnvStep(rng: Rng, state: GenState): FuzzStep {
  if (state.menuOpen) {
    state.menuOpen = false;
    return { kind: 'menu-close' };
  }
  const roll = rng.next();
  if (roll < 0.25) return { kind: 'turn' };
  if (roll < 0.5) {
    state.menuOpen = true;
    state.silentLost = false;
    return { kind: 'menu-open' };
  }
  if (roll < 0.75) {
    state.silentLost = false;
    return { kind: 'background' };
  }
  const mode = rng.chance(0.5) ? 'areas' : 'controls';
  if (mode === 'controls') state.silentLost = false;
  return { kind: 'redraw', mode };
}

export function generateSequence(seed: number, fixedLayout?: LayoutName): FuzzSequence {
  const rng = createRng(seed);
  const layout = fixedLayout ?? rng.pick(LAYOUTS);
  const orientation: Orientation = rng.chance(0.5) ? 'portrait' : 'landscape';
  const maxFingers = 1 + rng.int(3);
  const length = 4 + rng.int(10);
  const state: GenState = { active: new Map(), heldButton: new Map(), menuOpen: false, silentLost: false };
  const steps: FuzzStep[] = [];

  for (let i = 0; i < length; i += 1) {
    const freeFinger = [0, 1, 2].slice(0, maxFingers).find((id) => !state.active.has(id));
    if (state.active.size === 0) {
      if (state.menuOpen) steps.push(pickEnvStep(rng, state));
      else steps.push(pickDownStep(rng, layout, freeFinger ?? 0, state));
      continue;
    }
    const roll = rng.next();
    if (roll < 0.24) steps.push(pickEnvStep(rng, state));
    else if (freeFinger !== undefined && roll < 0.52) steps.push(pickDownStep(rng, layout, freeFinger, state));
    else steps.push(pickActiveStep(rng, layout, state));
  }

  if (state.menuOpen) {
    state.menuOpen = false;
    steps.push({ kind: 'menu-close' });
  }
  /* Leave one finger down on a button about a quarter of the time to check the held-finger rule. */
  const keepOne = !state.silentLost && rng.chance(0.25) ? [...state.heldButton.keys()][0] : undefined;
  for (const finger of [...state.active.keys()]) {
    if (finger === keepOne) continue;
    state.active.delete(finger);
    state.heldButton.delete(finger);
    const roll = rng.next();
    if (roll < 0.55) steps.push({ kind: 'lift', finger, delivery: rng.chance(0.5) ? 'origin' : 'captured' });
    else if (roll < 0.78)
      steps.push({ kind: 'lift-outside', finger, delivery: rng.chance(0.5) ? 'origin' : 'outside' });
    else if (roll < 0.9 || keepOne !== undefined) steps.push({ kind: 'cancel', finger });
    else {
      const mode = rng.chance(0.5) ? 'touchend-only' : 'silent';
      if (mode === 'silent') state.silentLost = true;
      steps.push({ kind: 'lost-lift', finger, mode });
    }
  }
  if (state.silentLost && state.active.size === 0) {
    const recovery = rng.pick(['tap-empty', 'background', 'menu'] as const);
    if (recovery === 'menu') steps.push({ kind: 'menu-open' }, { kind: 'menu-close' });
    else steps.push({ kind: recovery });
  }
  return { seed, layout, orientation, steps };
}

export function formatStep(step: FuzzStep): string {
  switch (step.kind) {
    case 'down-button':
      return `f${step.finger} down on ${step.button}`;
    case 'down-beside':
      return `f${step.finger} down beside ${step.button} (side ${step.side})`;
    case 'down-control':
      return `f${step.finger} down on stick/dpad (${step.angle}deg)`;
    case 'slide-button':
      return `f${step.finger} slide to ${step.button}`;
    case 'move-control':
      return `f${step.finger} move stick/dpad (${step.angle}deg)`;
    case 'move-outside':
      return `f${step.finger} move outside`;
    case 'lift':
      return `f${step.finger} lift (${step.delivery})`;
    case 'lift-outside':
      return `f${step.finger} lift outside (${step.delivery})`;
    case 'cancel':
      return `f${step.finger} pointercancel`;
    case 'lost-lift':
      return `f${step.finger} lost lift (${step.mode})`;
    case 'turn':
      return 'turn screen';
    case 'menu-open':
      return 'open menu';
    case 'menu-close':
      return 'close menu';
    case 'background':
      return 'background and back';
    case 'redraw':
      return `redraw (${step.mode})`;
    case 'tap-empty':
      return 'tap empty area';
  }
}

export function formatSequence(seq: FuzzSequence): string {
  const header = `seed=${seq.seed} layout=${seq.layout} start=${seq.orientation} (${seq.steps.length} steps)`;
  const lines = seq.steps.map((step, index) => `  ${index + 1}. ${formatStep(step)}`);
  return [header, ...lines].join('\n');
}

function isWellFormed(steps: readonly FuzzStep[]): boolean {
  const active = new Map<number, 'button' | 'control'>();
  let menuOpen = false;
  let silentLost = false;
  for (const step of steps) {
    switch (step.kind) {
      case 'down-button':
      case 'down-beside':
        if (active.has(step.finger)) return false;
        active.set(step.finger, 'button');
        break;
      case 'down-control':
        if (active.has(step.finger)) return false;
        active.set(step.finger, 'control');
        break;
      case 'slide-button':
        if (active.get(step.finger) !== 'button') return false;
        break;
      case 'move-control':
        if (active.get(step.finger) !== 'control') return false;
        break;
      case 'move-outside':
        if (!active.has(step.finger)) return false;
        break;
      case 'lift':
      case 'lift-outside':
      case 'cancel':
        if (!active.has(step.finger)) return false;
        active.delete(step.finger);
        if (active.size === 0) silentLost = false;
        break;
      case 'lost-lift':
        if (!active.has(step.finger)) return false;
        active.delete(step.finger);
        if (step.mode === 'silent') silentLost = true;
        else if (active.size === 0) silentLost = false;
        break;
      case 'menu-open':
        if (menuOpen) return false;
        menuOpen = true;
        silentLost = false;
        break;
      case 'menu-close':
        if (!menuOpen) return false;
        menuOpen = false;
        break;
      case 'background':
        silentLost = false;
        break;
      case 'redraw':
        if (step.mode === 'controls') silentLost = false;
        break;
      case 'tap-empty':
        if (active.size === 0) silentLost = false;
        break;
      case 'turn':
        break;
    }
  }
  const remaining = [...active.values()];
  const validEnd = remaining.length === 0 || (remaining.length === 1 && remaining[0] === 'button');
  return !menuOpen && !silentLost && validEnd;
}

export async function shrinkSequence(
  seq: FuzzSequence,
  check: (candidate: FuzzSequence) => Promise<string | null>,
  initialReason: string,
): Promise<{ seq: FuzzSequence; reason: string }> {
  let best = seq;
  let reason = initialReason;
  const trySteps = async (steps: FuzzStep[]): Promise<boolean> => {
    if (steps.length === 0 || !isWellFormed(steps)) return false;
    const candidate: FuzzSequence = { ...best, steps };
    const failure = await check(candidate);
    if (failure === null) return false;
    best = candidate;
    reason = failure;
    return true;
  };
  let changed = true;
  while (changed) {
    changed = false;
    for (let size = Math.floor(best.steps.length / 2); size >= 1; size = Math.floor(size / 2)) {
      for (let start = 0; start + size <= best.steps.length; start += 1) {
        const next = [...best.steps.slice(0, start), ...best.steps.slice(start + size)];
        if (await trySteps(next)) {
          changed = true;
          break;
        }
      }
      if (changed) break;
    }
  }
  return { seq: best, reason };
}
