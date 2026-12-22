import sharp from 'sharp';

import { judgeScreens, type ScreenResult } from './qa-play-screens.js';

/** The fields of a hosted build's `manifest.json` the play check reads. */
export type PlayManifest = {
  title?: string;
  /** The core SDK version the build was made with: the build's core pin. */
  sdk?: string;
  modes?: { id?: string; label?: string; tap?: string }[];
  screens?: { id: string; tap: string; root?: boolean }[];
  playArea?: false | { tap?: string; directToPlay?: boolean };
  controlBindings?: Record<string, string>;
  inputs?: {
    actions?: Record<string, string>;
    controls?: Record<string, { layout?: string; stick?: string }>;
    touch?: string;
    touchGroups?: unknown;
  };
};

/** One bridge message type seen by the shell; repeats of the same type in a row fold into `n`. */
export type PlayTraceEntry = { ms: number; dir: 'in' | 'out' | 'window'; t: string; n: number };

export type PlayInput = 'stick' | 'key' | 'tap' | 'swipe';

export type PlayObservation = {
  /** The shell's bridge state when the check ended (`__ogmHost.game.bridgeState`). */
  bridgeState: string | undefined;
  trace: PlayTraceEntry[];
  /** Milliseconds from opening the game to bridge ready plus first frame; null when that never happened in time. */
  bootMs: number | null;
  /** The shell's "Try again" button was on screen when the check ended. */
  tryAgain: boolean;
  tapPath: string[];
  /** The player steps the check actually ran, in order: open, each tap, the input (#2150). */
  steps?: string[];
  /** The manifest explicitly declares gameplay starts immediately. */
  tapPathDeclared?: boolean;
  /** The tap that never became tappable, if any. */
  tapFailed?: string;
  /** The tail of that tap's Playwright call log: why it failed (not visible, covered, detached, never stable). */
  tapError?: string;
  /** Luminance spread of the game frame after the tap path; near zero is a blank or covered frame. */
  frameStddev: number | null;
  /** Share of the game's drawn area (stick excluded) that changed with no input, and across one input. */
  idleChange: number | null;
  inputChange: number | null;
  /** The most any idle window changed once the frame settled: a drop or an animation one window missed (#2131). */
  idlePeak?: number | null;
  /** The frame was still changing by `SETTLED_CHANGE` or more when the input was tried: no movement verdict. */
  unsettled?: boolean;
  /** The game's own state across the input, against its idle samples (#2143); null when the game reports none. */
  stateChange?: StateInputChange | null;
  input: PlayInput | null;
  /** WebKit's Playwright API cannot synthesize a touch drag in a game canvas. */
  mouseSwipe?: boolean;
  /** The host stick was driven with synthetic pointer events, not a physical touchscreen. */
  syntheticTouch?: boolean;
  /** The host should draw a move stick (a declared `move` stick): a swipe then means it is gone. */
  expectsStick: boolean;
  /** Why the check stopped before it finished (its deadline, a browser crash). */
  stopped?: string;
  peakJsHeapBytes?: number | null;
  /** Estimate from decoded DOM images; CSS images, canvas and GPU textures are excluded. */
  peakDecodedImageBytes?: number | null;
  /** The non-root, non-play screens walked for the host Back, and whether the game menu offered Leave game. */
  screens?: ScreenResult[];
  leaveGame?: boolean;
  /** Game and build, for the lines that name a screen. */
  target?: string;
};

export type PlayVerdict = { failures: string[]; unchecked: string[]; unverifiedInput?: string };
export type ReplayVerification =
  | { matched: number; checked: number; mismatch?: { tick: number } }
  | { skipped: string };

/** A frame whose luminance barely varies is a flat loading layer or an empty canvas, not a game. */
export const BLANK_STDDEV = 4;
/** One input must change this much more of the frame than the same wait without input. */
export const MIN_INPUT_CHANGE = 0.02;
/**
 * A smaller input change still counts when it is this many times the most any idle window changed: a puzzle piece
 * shifting one column is about 2% of a phone frame and less in landscape, over a board that barely changes by itself
 * (#2131).
 */
export const INPUT_OVER_IDLE = 4;
/** The least one input must change of the frame under that rule: well above sprite noise, below one small piece. */
export const MIN_SMALL_INPUT_CHANGE = 0.005;
/** An idle change at or above this is a transition still in progress (a loading screen giving way to the game). */
export const SETTLED_CHANGE = 0.25;

/** The tap path a player takes from the title into play: the first mode's, else the play area's. */
export function firstTapPath(manifest: PlayManifest, modeId?: string): string[] {
  const tap = modeId
    ? manifest.modes?.find((mode) => mode.id === modeId)?.tap
    : (manifest.modes?.find((mode) => mode.tap)?.tap ?? (manifest.playArea ? manifest.playArea.tap : undefined));
  return tap
    ? tap
        .split('>')
        .map((text) => text.trim())
        .filter(Boolean)
    : [];
}

export function hasTapPath(manifest: PlayManifest): boolean {
  const tap = manifest.modes?.find((mode) => mode.tap)?.tap ?? (manifest.playArea ? manifest.playArea.tap : undefined);
  return (
    startsInPlay(manifest) ||
    (typeof tap === 'string' && (tap === '' || tap.split('>').every((part) => part.trim().length > 0)))
  );
}

/** An explicit declaration is separate from an empty or absent tap path. */
export function startsInPlay(manifest: PlayManifest): boolean {
  return manifest.playArea !== false && manifest.playArea?.directToPlay === true;
}

/** The game's gameplay layout determines whether the host must draw a move stick. */
export function expectsHostStick(manifest: PlayManifest): boolean {
  if (manifest.inputs?.touch === 'self') return false;
  const controls = manifest.inputs?.controls;
  if (controls) {
    const set = controls.gameplay;
    return set?.layout !== 'tap' && set?.stick === 'move';
  }
  return (
    !manifest.inputs?.touchGroups && manifest.inputs?.touch !== 'self' && manifest.inputs?.actions?.move === 'stick'
  );
}

/** The key bound to a move, rightward first: one step of the player when the host draws no stick. */
export function moveKey(manifest: PlayManifest): string | undefined {
  const bindings = Object.entries(manifest.controlBindings ?? {});
  return (bindings.find(([, action]) => action === 'move.right') ??
    bindings.find(([, action]) => action.startsWith('move')))?.[0];
}

/**
 * The target game's API answers, from its published build. The QA account cannot read a private game it has no access to,
 * so the check answers only that game's own routes and lets every other request reach the real API. Writes are
 * absorbed so a QA run never records a play or a save on someone's game.
 */
export function gameApiAnswer(input: {
  gameId: string;
  buildId: string;
  title: string;
  doc: unknown;
  designRev?: number;
  method: string;
  /** The path after `/api/v1/games/<gameId>`, without the query. */
  path: string;
}): { status: number; body?: unknown } {
  if (input.method !== 'GET') return { status: 204 };
  if (input.path === '')
    return {
      status: 200,
      body: {
        id: input.gameId,
        ownerId: 'qa-play-check',
        title: input.title,
        slug: null,
        visibility: 'private',
        repoVisibility: 'private',
        repo: null,
        createdAt: '1970-01-01T00:00:00.000Z',
        delistedAt: null,
        creationStatus: 'ready',
      },
    };
  if (input.path === '/branches/main/design')
    return { status: 200, body: { rev: input.designRev ?? 1, buildId: input.buildId, doc: input.doc } };
  if (input.path === '/saves') return { status: 200, body: { slots: [] } };
  return { status: 404, body: { error: 'not_found' } };
}

/** One sample of the game's own state: the shell's replay keyframe (`__ogmHost.game.captureReplay`). */
export type StateSample = { tick: number; state: unknown };

/** State fields the input changed that no idle sample changed, and the game ticks each side covered. */
export type StateInputChange = { novel: string[]; idleTicks: number; inputTicks: number };

function stateLeaves(value: unknown, path: string, out: Map<string, string>): Map<string, string> {
  if (value !== null && typeof value === 'object')
    for (const [key, child] of Object.entries(value)) stateLeaves(child, path ? `${path}.${key}` : key, out);
  else out.set(path, JSON.stringify(value));
  return out;
}

function changedLeaves(a: unknown, b: unknown): string[] {
  const [left, right] = [stateLeaves(a, '', new Map()), stateLeaves(b, '', new Map())];
  return [...new Set([...left.keys(), ...right.keys()])].filter((path) => left.get(path) !== right.get(path));
}

/**
 * Which state fields one input changed that the game never changed by itself. A frame diff cannot tell a puzzle piece
 * shifting one column from the same piece dropping a row, or from a mascot's idle animation beside a small board
 * (Blobs in landscape, #2143); the game's state can: a drop changes the piece's row in the idle samples too, the key
 * changes its column. `idle` runs oldest first and ends with the sample taken just before the input.
 */
export function stateInputChange(idle: readonly StateSample[], after: StateSample): StateInputChange | null {
  const before = idle.at(-1);
  // An imported game reports null or its save as one string: no field there follows the player.
  if (!before || idle.length < 2 || typeof after.state !== 'object' || after.state === null) return null;
  const seen = new Set<string>();
  for (let index = 1; index < idle.length; index += 1)
    for (const path of changedLeaves(idle[index - 1]!.state, idle[index]!.state)) seen.add(path);
  return {
    novel: changedLeaves(before.state, after.state).filter((path) => !seen.has(path)),
    idleTicks: before.tick - idle[0]!.tick,
    inputTicks: after.tick - before.tick,
  };
}

/**
 * The input moved the game by its own state: it changed a field no idle sample changed, the idle samples covered at
 * least `INPUT_OVER_IDLE` times the input's ticks (time for the game's own periodic changes, such as a piece landing,
 * to show), and the frame visibly changed. Short idle cover proves nothing, so it does not pass.
 */
export function stateMoved(change: StateInputChange | null | undefined, inputChange: number): boolean {
  return (
    !!change &&
    change.novel.length > 0 &&
    change.inputTicks > 0 &&
    change.idleTicks >= INPUT_OVER_IDLE * change.inputTicks &&
    inputChange >= MIN_SMALL_INPUT_CHANGE
  );
}

/**
 * The game's own state says the input did nothing: it changed no field the idle samples left alone, over idle samples
 * long enough (`INPUT_OVER_IDLE` times the input's ticks) to have seen the game's periodic changes. A falling piece can
 * still change the frame by the small-change rule while a dead key is held (Blobs phone, #2166), so this vetoes a
 * frame-only pass.
 */
export function stateUnmoved(change: StateInputChange | null | undefined): boolean {
  return (
    !!change &&
    change.novel.length === 0 &&
    change.inputTicks > 0 &&
    change.idleTicks >= INPUT_OVER_IDLE * change.inputTicks
  );
}

/** Did the game report a first frame to the shell? */
export function sawFirstFrame(trace: readonly PlayTraceEntry[]): boolean {
  return trace.some((entry) => entry.dir === 'in' && entry.t === 'load.frame');
}

/** Keep the last observed bridge state when the browser can no longer answer. */
export function updatePlayState(
  observation: PlayObservation,
  state: { bridge: string | undefined; trace: PlayTraceEntry[] } | null,
): boolean {
  if (state === null) return false;
  observation.bridgeState = state.bridge;
  observation.trace = state.trace;
  return true;
}

/** A late first frame is usable; without one the cause of a boot timeout is unknown. */
export function bootDeadlineFailure(bridge: string | undefined, firstFrameSeen: boolean): string | undefined {
  return bridge === 'ready' && firstFrameSeen
    ? undefined
    : 'inconclusive: boot exceeded its wall-time budget; inspect bridge trace to distinguish game and host';
}

/** The last ~600 chars of a tap error's call log (og#1417: the reason was dropped and workers guessed for hours). */
export function tapErrorTail(message: string, limit = 600): string {
  const log = message.includes('Call log:') ? message.slice(message.indexOf('Call log:') + 9) : message;
  return log.trim().slice(-limit);
}

/** The call log's last reason line ("<div> intercepts pointer events", "element is not stable"), else its last state line. */
export function tapStateLine(tail: string | undefined): string | undefined {
  const lines = tail
    ?.split('\n')
    .map((line) => line.replace(/^[\s-]+/u, '').trim())
    .filter(
      (line) =>
        line && !/^(\d+ × )?(retrying|attempting|waiting \d+ms|scrolling|done scrolling|performing)/u.test(line),
    );
  // A timeout mid-retry ends on a progress step; the reason is the last line that names a blocker.
  return (
    lines
      ?.filter((line) =>
        / intercepts pointer events|element is not |outside of the viewport|not attached|detached/u.test(line),
      )
      .at(-1) ?? lines?.at(-1)
  );
}

export function judgePlay(
  observation: PlayObservation,
  errors: readonly string[] = [],
  { requireInputEvidence = false } = {},
): PlayVerdict {
  const failures: string[] = [...errors];
  const unchecked: string[] = [];
  let unverifiedInput: string | undefined;
  if (observation.mouseSwipe) unchecked.push('touch drag was not exercised; the canvas swipe used a mouse');
  if (observation.syntheticTouch) unchecked.push('touch drag used synthetic pointer events');
  if (observation.stopped !== undefined) failures.push(`the check stopped: ${observation.stopped}`);
  if (observation.bridgeState === 'error' || (observation.stopped === undefined && observation.bridgeState !== 'ready'))
    failures.push(`bridge ${observation.bridgeState ?? 'never connected'}`);
  if (observation.tryAgain) failures.push('the shell shows Try again');
  if (observation.stopped === undefined) {
    if (!sawFirstFrame(observation.trace)) failures.push('the game never reported load.frame');
    else if (observation.bootMs === null) failures.push('the game did not reach ready and its first frame in time');
  }
  if (observation.tapFailed !== undefined) {
    const why = tapStateLine(observation.tapError);
    failures.push(`could not tap "${observation.tapFailed}"${why ? ` (${why})` : ''}`);
  }
  if (!observation.tapPath.length && !observation.tapPathDeclared) unchecked.push('the manifest names no tap path');
  if (observation.frameStddev !== null && observation.frameStddev < BLANK_STDDEV)
    failures.push(`the game frame is blank (luminance spread ${observation.frameStddev.toFixed(1)})`);
  if (observation.inputChange !== null && observation.idleChange !== null) {
    const peak = (observation.idlePeak ?? 0) > observation.idleChange ? ` (peak ${share(observation.idlePeak!)})` : '';
    const state = observation.stateChange;
    const stateLine = state
      ? `; state ${state.novel.length ? state.novel.slice(0, 3).join(', ') : 'no new field'} over ${state.inputTicks} ticks, idle ${state.idleTicks}`
      : '';
    const measured = `idle ${share(observation.idleChange)}${peak}, input ${share(observation.inputChange)}${stateLine}`;
    const maxIdleChange = Math.max(observation.idleChange, observation.idlePeak ?? 0);
    const smallMoveOverIdle =
      observation.inputChange >= MIN_SMALL_INPUT_CHANGE && observation.inputChange >= INPUT_OVER_IDLE * maxIdleChange;
    const frameMoved = observation.inputChange - observation.idleChange >= MIN_INPUT_CHANGE || smallMoveOverIdle;
    const ambiguousFrameMove =
      requireInputEvidence &&
      frameMoved &&
      !smallMoveOverIdle &&
      observation.inputChange - maxIdleChange < MIN_INPUT_CHANGE;
    const vetoed = frameMoved && stateUnmoved(state);
    // To verify release input from pixels, require a settled frame and account for every sampled idle window.
    const moved =
      (frameMoved && !ambiguousFrameMove && !vetoed && (!requireInputEvidence || !observation.unsettled)) ||
      stateMoved(state, observation.inputChange);
    // Without a host stick or a move key the swipe is a guess at the game's controls: a still frame is not proof it broke.
    if (!moved && observation.input === 'swipe' && !observation.expectsStick) {
      unverifiedInput = `no host stick or move key to try, and a swipe changed nothing (${measured})`;
      unchecked.push(unverifiedInput);
    } else if (!moved && observation.input === 'tap') {
      unverifiedInput = `a gameplay tap had no measurable effect (${measured})`;
      unchecked.push(unverifiedInput);
    } else if (!moved && observation.unsettled) {
      // Not a movement failure, but no pass either: a moving scene with dead controls must not go green.
      const reason = `the frame never settled before the input, so movement was not judged (${measured})`;
      if (requireInputEvidence) unverifiedInput = reason;
      else failures.push(`inconclusive: ${reason}`);
    } else if (!moved && ambiguousFrameMove && !vetoed) {
      unverifiedInput = `the frame moved about as much while idle as it did after input (${measured})`;
    } else if (vetoed)
      failures.push(`one ${observation.input ?? 'input'} changed the frame but not the game state (${measured})`);
    else if (!moved) failures.push(`one ${observation.input ?? 'input'} did not change the frame (${measured})`);
  } else if (!failures.length) failures.push('no input was tried');
  const screens = judgeScreens(observation);
  failures.push(...screens.failures);
  unchecked.push(...screens.unchecked);
  return unverifiedInput ? { failures, unchecked, unverifiedInput } : { failures, unchecked };
}

/** Make replay verification part of the verdict for deployments that require deterministic replay. */
export function requiredReplayFailure(replay: ReplayVerification | undefined, required: boolean): string | undefined {
  if (!required) return undefined;
  if (!replay) return 'required replay capture is unavailable';
  if ('skipped' in replay) return `required replay was skipped: ${replay.skipped}`;
  if (replay.checked < 1) return 'required replay checked no keyframes';
  if (replay.mismatch) return `required replay mismatched at tick ${replay.mismatch.tick}`;
  if (replay.matched !== replay.checked) return `required replay matched ${replay.matched}/${replay.checked} keyframes`;
  return undefined;
}

function share(value: number): string {
  return `${Math.round(value * 100)}%`;
}

const THUMB = 96;

/** A rectangle in fractions (0-1) of the frame. */
export type FrameRect = { left: number; top: number; width: number; height: number };

/* One thumbnail cell of margin: downscaling smears an excluded overlay into the cells around it. */
const inside = (rects: readonly FrameRect[], x: number, y: number, pad = 1 / THUMB) =>
  rects.some((r) => x >= r.left - pad && x < r.left + r.width + pad && y >= r.top - pad && y < r.top + r.height + pad);

/** Downscaled RGB pixels of the frame, or of one area of it, so the comparison ignores sub-pixel noise and stays fast. */
async function thumbnail(png: Buffer, area?: FrameRect): Promise<Buffer> {
  let image = sharp(png);
  if (area) {
    const { width = 1, height = 1 } = await image.metadata();
    const left = Math.min(width - 1, Math.floor(area.left * width));
    const top = Math.min(height - 1, Math.floor(area.top * height));
    image = sharp(
      await image
        .extract({
          left,
          top,
          width: Math.max(1, Math.min(width - left, Math.ceil(area.width * width))),
          height: Math.max(1, Math.min(height - top, Math.ceil(area.height * height))),
        })
        .toBuffer(),
    );
  }
  return image.resize(THUMB, THUMB, { fit: 'fill' }).removeAlpha().raw().toBuffer();
}

function colourDelta(a: Buffer, ai: number, b: Buffer, bi: number): number {
  return Math.abs(a[ai]! - b[bi]!) + Math.abs(a[ai + 1]! - b[bi + 1]!) + Math.abs(a[ai + 2]! - b[bi + 2]!);
}

/** Standard deviation of the frame's luminance. */
export async function frameStddev(png: Buffer): Promise<number> {
  const pixels = await thumbnail(png);
  const values: number[] = [];
  for (let index = 0; index < pixels.length; index += 3)
    values.push(pixels[index]! * 0.2126 + pixels[index + 1]! * 0.7152 + pixels[index + 2]! * 0.0722);
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  return Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length);
}

/**
 * Where the game draws: the bounding box of pixels unlike the top-left corner, so flat letterbox bars drop out.
 * Pixels inside `exclude` (the host's stick) do not count. A flat frame is all drawn area.
 */
export async function drawnArea(png: Buffer, exclude: readonly FrameRect[] = []): Promise<FrameRect> {
  const pixels = await thumbnail(png);
  let [minX, minY, maxX, maxY] = [THUMB, THUMB, -1, -1];
  for (let y = 0; y < THUMB; y += 1)
    for (let x = 0; x < THUMB; x += 1) {
      if (inside(exclude, (x + 0.5) / THUMB, (y + 0.5) / THUMB)) continue;
      if (colourDelta(pixels, (y * THUMB + x) * 3, pixels, 0) <= 48) continue;
      [minX, minY, maxX, maxY] = [Math.min(minX, x), Math.min(minY, y), Math.max(maxX, x), Math.max(maxY, y)];
    }
  if (maxX < 0) return { left: 0, top: 0, width: 1, height: 1 };
  return { left: minX / THUMB, top: minY / THUMB, width: (maxX + 1 - minX) / THUMB, height: (maxY + 1 - minY) / THUMB };
}

/**
 * Share of the game's drawn area (see `drawnArea`, taken from `before`) whose colour moved by more than a little
 * between two shots, or over `area` when given. Pixels inside `exclude` (the host's stick, which moves with the
 * input) are left out.
 */
export async function changedShare(
  before: Buffer,
  after: Buffer,
  exclude: readonly FrameRect[] = [],
  area?: FrameRect,
): Promise<number> {
  area ??= await drawnArea(before, exclude);
  const [a, b] = await Promise.all([thumbnail(before, area), thumbnail(after, area)]);
  let changed = 0;
  let counted = 0;
  for (let y = 0; y < THUMB; y += 1)
    for (let x = 0; x < THUMB; x += 1) {
      const fx = area.left + ((x + 0.5) / THUMB) * area.width;
      const fy = area.top + ((y + 0.5) / THUMB) * area.height;
      if (inside(exclude, fx, fy)) continue;
      counted += 1;
      const index = (y * THUMB + x) * 3;
      if (colourDelta(a, index, b, index) > 48) changed += 1;
    }
  return counted ? changed / counted : 0;
}

/**
 * The idle baseline: two shots `waitMs` apart whose change is under `SETTLED_CHANGE`, so a loading screen that gives
 * way to the game during the wait is not taken for the game idling (#2036). After `tries` pairs it returns the last
 * one with `settled: false`. A settled frame is then watched for `peakWindows` more waits: `idlePeak` is the most any
 * window changed, so a periodic change (a piece dropping, an animation) one window missed is still counted (#2131).
 * `idle` is the last shot and `idleChange` its window, the one just before the input.
 */
export async function settledBaseline(
  shot: () => Promise<Buffer>,
  wait: (ms: number) => Promise<unknown>,
  exclude: readonly FrameRect[],
  { waitMs = 800, tries = 8, peakWindows = 2 } = {},
): Promise<{
  before: Buffer;
  idle: Buffer;
  area: FrameRect;
  idleChange: number;
  idlePeak: number;
  settled: boolean;
}> {
  let before = await shot();
  for (let attempt = 1; ; attempt += 1) {
    await wait(waitMs);
    const idle = await shot();
    // One crop for the idle and input comparisons, so their shares are comparable.
    const area = await drawnArea(before, exclude);
    const idleChange = await changedShare(before, idle, exclude, area);
    const settled = idleChange < SETTLED_CHANGE;
    if (!settled && attempt < tries) {
      before = idle;
      continue;
    }
    let [last, lastChange, idlePeak] = [idle, idleChange, idleChange];
    for (let window = 0; settled && window < peakWindows; window += 1) {
      await wait(waitMs);
      const next = await shot();
      lastChange = await changedShare(last, next, exclude, area);
      idlePeak = Math.max(idlePeak, lastChange);
      last = next;
    }
    return { before, idle: last, area, idleChange: lastChange, idlePeak, settled };
  }
}

/**
 * Runs in the shell page before its scripts: records the bridge's message types in both directions (the bridge talks
 * over a MessagePort; the game's hello arrives on the window). Other ports (React's scheduler) carry no `t` and are
 * skipped. Self-contained: Playwright serializes it into the page.
 *
 * `stallMs` (replays only) holds the game's load reports after its first one for that long, then delivers them in
 * order: the silence Blobs leaves while it compiles shaders on a loaded phone (#1267), on demand.
 */
export function installPlayTrace(stallMs = 0): void {
  const host = window as unknown as { __playTrace?: PlayTraceEntry[] };
  const trace: PlayTraceEntry[] = (host.__playTrace = []);
  const start = performance.now();
  const note = (dir: PlayTraceEntry['dir'], data: unknown): string | undefined => {
    let type: unknown;
    try {
      type = (typeof data === 'string' ? (JSON.parse(data) as { t?: unknown }) : (data as { t?: unknown } | null))?.t;
    } catch {
      return undefined;
    }
    if (typeof type !== 'string') return undefined;
    const boundedType = type.slice(0, 120);
    const last = trace[trace.length - 1];
    if (last && last.dir === dir && last.t === boundedType) last.n += 1;
    else if (trace.length < 300) trace.push({ ms: Math.round(performance.now() - start), dir, t: boundedType, n: 1 });
    return boundedType;
  };
  let stallUntil: number | undefined;
  const held: (() => unknown)[] = [];
  const post = MessagePort.prototype.postMessage;
  MessagePort.prototype.postMessage = function (this: MessagePort, ...args: Parameters<MessagePort['postMessage']>) {
    note('out', args[0]);
    return post.apply(this, args);
  } as MessagePort['postMessage'];
  const onmessage = Object.getOwnPropertyDescriptor(MessagePort.prototype, 'onmessage')!;
  Object.defineProperty(MessagePort.prototype, 'onmessage', {
    configurable: true,
    get(this: MessagePort) {
      return onmessage.get!.call(this) as unknown;
    },
    set(this: MessagePort, handler: unknown) {
      onmessage.set!.call(
        this,
        typeof handler === 'function'
          ? function (this: MessagePort, event: MessageEvent) {
              const type = note('in', event.data);
              const deliver = () => (handler as (event: MessageEvent) => unknown).call(this, event);
              if (stallMs > 0 && type?.startsWith('load.')) {
                // The first report arms the shell's stall timer; the silence starts after it.
                if (stallUntil === undefined) {
                  stallUntil = performance.now() + stallMs;
                  return deliver();
                }
                if (held.length || performance.now() < stallUntil) {
                  if (!held.length)
                    setTimeout(() => held.splice(0).forEach((release) => release()), stallUntil - performance.now());
                  held.push(deliver);
                  return undefined;
                }
              }
              return deliver();
            }
          : handler,
      );
    },
  });
  window.addEventListener(
    'message',
    (event) => {
      if (event.source !== window) note('window', event.data);
    },
    true,
  );
}
