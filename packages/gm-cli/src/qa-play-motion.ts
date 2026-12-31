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
/** More groups of change than this in one window is the whole scene flickering (see `patchesOf`). */
const MAX_GROUPS = 8;
/** A third of the thumbnail's cells: a patch longer than this either way is an edge, not a sprite. */
const MAX_SPAN = 32;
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
 * How far `shots` are from every picture the idle scene showed: each shot's least change from any of `idles` but
 * itself, at the place `rank` (0-1) of the sorted values, so all but that share of the shots changed at least as much.
 * A full-screen flash that lands in a few shots, or in a few idle ones, does not move it; a sprite that walked away
 * does, because no idle shot has it there (#4400).
 */
async function unlikeIdle(
  shots: readonly Buffer[],
  idles: readonly Buffer[],
  exclude: readonly FrameRect[],
  area: FrameRect,
  rank: number,
) {
  const least: number[] = [];
  for (const shot of shots) {
    const others = idles.filter((idle) => idle !== shot);
    least.push(Math.min(...(await Promise.all(others.map((idle) => changedShare(idle, shot, exclude, area))))));
  }
  return least.sort((a, b) => a - b)[Math.floor(least.length * rank)]!;
}

/**
 * The input's measures over `walk`, the shots taken while it is held: how much its first shot changed from `idle`,
 * how far a patch travelled, and whether the whole view kept scrolling where the idle burst did not (#4382).
 *
 * In a scene that flashes, one shot against one idle shot says only where the flashes fell, so the input and idle
 * changes are both `unlikeIdle` there (#4400). A scene whose idle shots are all unlike each other scrolls by itself,
 * it does not flash, and is measured as before.
 */
export async function measureInput(
  baseline: Pick<Awaited<ReturnType<typeof settledBaseline>>, 'idle' | 'idles' | 'area' | 'idlePeak' | 'idleSweep'>,
  walk: readonly Buffer[],
  exclude: readonly FrameRect[],
) {
  const { idle, idles, area } = baseline;
  const inputChange = await changedShare(idle, walk[0]!, exclude, area);
  const { travel: inputTravel, sweep, peak } = await burstTravel(walk, exclude, area);
  const measured = { inputChange, inputTravel, scrolled: sweep >= 0.5 && baseline.idleSweep < 0.5 };
  if (Math.max(inputChange, peak, baseline.idlePeak) <= PATCH_MAX) return measured;
  const idleChange = await unlikeIdle(idles, idles, exclude, area, 1 / 2);
  if (idleChange > PATCH_MAX) return measured;
  // Stricter than idle: a torch or a shake that by chance shows a new picture in half the shots is not a walk.
  const held = await unlikeIdle(walk, idles, exclude, area, 1 / 3);
  return { ...measured, inputChange: held, idleChange, idlePeak: idleChange, flashing: true };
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

/**
 * The changed cells grouped into patches of cells at most one cell apart (#4382). A sprite makes one patch, a
 * flickering torch another; a fading light or a shaking camera makes dozens of specks and edges all over, so a window
 * with more than `MAX_GROUPS` groups, or more than `PATCH_MAX` changed, has none. A patch has at least 3 cells and
 * spans at most a third of the frame either way: longer is an edge, not a sprite.
 */
function patchesOf({ cells, counted }: { cells: [number, number][]; counted: number }): Patch[] {
  if (cells.length > PATCH_MAX * counted) return [];
  const left = new Set(cells.map(([x, y]) => `${x},${y}`));
  const groups: [number, number][][] = [];
  for (const [x, y] of cells) {
    if (!left.delete(`${x},${y}`)) continue;
    const group: [number, number][] = [[x, y]];
    for (let index = 0; index < group.length; index += 1)
      for (let dy = -2; dy <= 2; dy += 1)
        for (let dx = -2; dx <= 2; dx += 1) {
          const [nx, ny] = [group[index]![0] + dx, group[index]![1] + dy];
          if (left.delete(`${nx},${ny}`)) group.push([nx, ny]);
        }
    groups.push(group);
  }
  if (groups.length > MAX_GROUPS) return [];
  const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
  return groups.flatMap((group) => {
    const [xs, ys] = [group.map(([x]) => x), group.map(([, y]) => y)];
    const box: Patch['box'] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    const long = box[2] - box[0] >= MAX_SPAN || box[3] - box[1] >= MAX_SPAN;
    return group.length < 3 || long ? [] : [{ centre: [mean(xs), mean(ys)], box }];
  });
}

/** Two windows in a row both hold the sprite at the shot between them, so one moving thing's patches touch. */
const touch = (a: Patch, b: Patch) =>
  a.box[0] <= b.box[2] + 1 && b.box[0] <= a.box[2] + 1 && a.box[1] <= b.box[3] + 1 && b.box[1] <= a.box[3] + 1;
const step = (a: Patch, b: Patch) => [b.centre[0] - a.centre[0], b.centre[1] - a.centre[1]] as const;

/**
 * How far, in thumbnail cells, a compact patch of change kept travelling one way over a burst of shots: a sprite
 * walking, however small (#4382). Each window between two shots gives its patches (see `patchesOf`), none when the
 * whole scene changed (a lightning flash, a fade). A patch is followed into the next window's patches that touch it,
 * so unrelated flickers do not join, and a torch flickering in place steps nowhere. Two steps in a row that agree in
 * direction count, so one shake of the camera does not; `travel` is 0 when no two steps agree. `sweep` is the share
 * of windows where more than `PATCH_MAX` changed: near 1 for a camera scrolling all along. `peak` is the most any
 * window changed.
 */
export async function burstTravel(shots: readonly Buffer[], exclude: readonly FrameRect[], area: FrameRect) {
  const windows = await Promise.all(
    shots.slice(1).map((after, index) => changedCells(shots[index]!, after, exclude, area, true)),
  );
  const patches = windows.map(patchesOf);
  let travel = 0;
  for (let index = 1; index + 1 < patches.length; index += 1)
    for (const middle of patches[index]!)
      for (const before of patches[index - 1]!.filter((patch) => touch(patch, middle)))
        for (const after of patches[index + 1]!.filter((patch) => touch(middle, patch))) {
          const [a, b] = [step(before, middle), step(middle, after)];
          if (a[0] * b[0] + a[1] * b[1] > 0) travel = Math.max(travel, Math.min(Math.hypot(...a), Math.hypot(...b)));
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
 * its last shot, the one just before the input, and `idles` all of them; `idleChange` is the last `waitMs` window.
 */
export async function settledBaseline(
  shot: Shot,
  wait: Wait,
  exclude: readonly FrameRect[],
  { waitMs = 800, tries = 8, peakWindows = 2, stepMs = 250, stillMs = 1_000, capMs = 6_000 } = {},
): Promise<{
  before: Buffer;
  idle: Buffer;
  idles: Buffer[];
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
    // The larger of the two: a flash can hide all but the HUD from one of them (#4400).
    const [first, second] = await Promise.all([drawnArea(before, exclude), drawnArea(idle, exclude)]);
    const area = second.width * second.height > first.width * first.height ? second : first;
    const idleChange = await changedShare(before, idle, exclude, area);
    const settled = idleChange < SETTLED_CHANGE;
    if (!settled && attempt < tries) {
      before = idle;
      continue;
    }
    let [last, lastChange, idlePeak] = [idle, idleChange, idleChange];
    const waits = [before, idle];
    for (let window = 0; settled && window < peakWindows; window += 1) {
      await wait(waitMs);
      const next = await shot();
      lastChange = await changedShare(last, next, exclude, area);
      idlePeak = Math.max(idlePeak, lastChange);
      last = next;
      waits.push(next);
    }
    const shots = await burst(shot, wait);
    const { travel: idleTravel, sweep: idleSweep, peak } = await burstTravel([last, ...shots], exclude, area);
    // An animation that shows only in the idle burst still counts against the input (#4382 review).
    idlePeak = Math.max(idlePeak, peak);
    const still = start?.still ?? true;
    return {
      before,
      idle: shots.at(-1)!,
      idles: [...waits, ...shots],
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
