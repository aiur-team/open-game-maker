import {
  BLANK_STDDEV,
  changedCells,
  changedShare,
  drawnArea,
  frameStddev,
  SETTLED_CHANGE,
  type FrameRect,
} from './qa-play-check.js';

/** A window that changes less than this share of the drawn area is a still picture: sprite noise, a flicker. */
export const STILL_CHANGE = 0.01;
/** Change over more than this share of the drawn area is the whole scene changing, not one thing moving. */
export const PATCH_MAX = 0.25;

type Shot = () => Promise<Buffer>;
type Wait = (ms: number) => Promise<unknown>;

/**
 * Waits until the game's picture has stood still for `stillMs`, each `stepMs` window changing under `STILL_CHANGE`,
 * so a room fading in is over before idle is measured (#4382). A blank frame (the black hold before a fade) is not a
 * still picture. Gives up after `capMs` with `still: false`: an always-animated scene is judged as before.
 */
async function stillPicture(
  shot: Shot,
  wait: Wait,
  exclude: readonly FrameRect[],
  { stepMs, stillMs, capMs }: { stepMs: number; stillMs: number; capMs: number },
): Promise<{ last: Buffer; still: boolean }> {
  let last = await shot();
  let stillFor = 0;
  for (let spent = 0; stillFor < stillMs && spent < capMs; spent += stepMs) {
    await wait(stepMs);
    const next = await shot();
    const quiet =
      (await changedShare(last, next, exclude, undefined, true)) < STILL_CHANGE &&
      (await frameStddev(next, exclude)) >= BLANK_STDDEV;
    stillFor = quiet ? stillFor + stepMs : 0;
    last = next;
  }
  return { last, still: stillFor >= stillMs };
}

/**
 * The input's measures over `walk`, the shots taken while it is held: how much its first shot changed from `idle`,
 * how far a patch travelled, and whether the whole view kept scrolling where the idle burst did not (#4382).
 */
export async function measureInput(
  baseline: { idle: Buffer; area: FrameRect; idleSweep: number },
  walk: readonly Buffer[],
  exclude: readonly FrameRect[],
) {
  const inputChange = await changedShare(baseline.idle, walk[0]!, exclude, baseline.area);
  const { travel: inputTravel, sweep } = await burstTravel(walk, exclude, baseline.area);
  return { inputChange, inputTravel, scrolled: sweep >= 0.5 && baseline.idleSweep < 0.5 };
}

/** `count` shots, each `gapMs` after the last, for `burstTravel`. */
export async function burst(shot: Shot, wait: Wait, count = 10, gapMs = 100): Promise<Buffer[]> {
  const shots: Buffer[] = [];
  while (shots.length < count) {
    await wait(gapMs);
    shots.push(await shot());
  }
  return shots;
}

type Patch = { centre: [number, number]; box: [number, number, number, number] };

/** The changed cells as one patch, or none when too few or too many (more than `PATCH_MAX`) changed. */
function patchOf({ cells, counted }: { cells: [number, number][]; counted: number }): Patch | undefined {
  if (cells.length < 3 || cells.length > PATCH_MAX * counted) return undefined;
  const [xs, ys] = [cells.map(([x]) => x), cells.map(([, y]) => y)];
  const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
  return { centre: [mean(xs), mean(ys)], box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
}

/** Two windows in a row both hold the sprite at the shot between them, so one moving thing's patches touch. */
const touch = (a: Patch, b: Patch) =>
  a.box[0] <= b.box[2] + 1 && b.box[0] <= a.box[2] + 1 && a.box[1] <= b.box[3] + 1 && b.box[1] <= a.box[3] + 1;

/**
 * How far, in thumbnail cells, a compact patch of change kept travelling one way over a burst of shots: a sprite
 * walking, however small (#4382). Each window between two shots gives a patch, unless nothing changed or the whole
 * scene did (a lightning flash, a fade). A step joins the patches of two windows in a row that touch, so unrelated
 * flickers far apart do not; two steps in a row that agree in direction count, so one shake of the camera does not.
 * `travel` is 0 when no two steps agree. `sweep` is the share of windows where more than `PATCH_MAX` changed: near 1
 * for a camera scrolling all along. `peak` is the most any window changed.
 */
export async function burstTravel(shots: readonly Buffer[], exclude: readonly FrameRect[], area: FrameRect) {
  const windows = await Promise.all(
    shots.slice(1).map((after, index) => changedCells(shots[index]!, after, exclude, area, true)),
  );
  const patches = windows.map(patchOf);
  const steps = patches.slice(1).map((patch, index) => {
    const last = patches[index];
    return patch && last && touch(last, patch)
      ? [patch.centre[0] - last.centre[0], patch.centre[1] - last.centre[1]]
      : undefined;
  });
  let travel = 0;
  for (let index = 1; index < steps.length; index += 1) {
    const [a, b] = [steps[index - 1], steps[index]];
    if (a && b && a[0]! * b[0]! + a[1]! * b[1]! > 0)
      travel = Math.max(travel, Math.min(Math.hypot(a[0]!, a[1]!), Math.hypot(b[0]!, b[1]!)));
  }
  const shares = windows.map(({ cells, counted }) => (counted ? cells.length / counted : 0));
  const sweep = shares.length ? shares.filter((share) => share > PATCH_MAX).length / shares.length : 0;
  return { travel, sweep, peak: Math.max(0, ...shares) };
}

/**
 * The idle baseline. First the picture must stand still (see `stillPicture`); then two shots `waitMs` apart whose
 * change is under `SETTLED_CHANGE`, so a loading screen that gives way to the game during the wait is not taken for
 * the game idling (#2036). After `tries` pairs it returns the last one with `settled: false`. A settled frame is then
 * watched for `peakWindows` more waits: `idlePeak` is the most any window changed, so a periodic change (a piece
 * dropping, an animation) one window missed is still counted (#2131). A last `burst` gives `idleTravel` and
 * `idleSweep` (see `burstTravel`) with no input: another character walking, a scene that scrolls by itself. `idle` is
 * its last shot, the one just before the input; `idleChange` is the last `waitMs` window.
 */
export async function settledBaseline(
  shot: Shot,
  wait: Wait,
  exclude: readonly FrameRect[],
  { waitMs = 800, tries = 8, peakWindows = 2, stepMs = 250, stillMs = 1_000, capMs = 6_000 } = {},
): Promise<{
  before: Buffer;
  idle: Buffer;
  area: FrameRect;
  idleChange: number;
  idlePeak: number;
  idleTravel: number;
  idleSweep: number;
  settled: boolean;
  still: boolean;
}> {
  const start = stillMs > 0 ? await stillPicture(shot, wait, exclude, { stepMs, stillMs, capMs }) : undefined;
  let before = start?.last ?? (await shot());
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
    const shots = await burst(shot, wait);
    const { travel: idleTravel, sweep: idleSweep, peak } = await burstTravel([last, ...shots], exclude, area);
    // An animation that shows only in the idle burst still counts against the input (#4382 review).
    idlePeak = Math.max(idlePeak, peak);
    const still = start?.still ?? true;
    return {
      before,
      idle: shots.at(-1)!,
      area,
      idleChange: lastChange,
      idlePeak,
      idleTravel,
      idleSweep,
      settled,
      still,
    };
  }
}
