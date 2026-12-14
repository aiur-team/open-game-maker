import type { Grid } from './grid.js';
import type { Camera, Cell, Finding, Piece, Scene } from './model.js';
import { screenBox } from './overlap.js';
import { frameCenter } from './view.js';

/** A rendered frame of the game at the check's camera, as luma (0-255), one byte per camera pixel. */
export interface FrameLuma {
  width: number;
  height: number;
  luma: Uint8Array | Buffer;
}

/** The best exit must be brighter than this share of the frame (the way forward is the brightest part of it). */
export const EXIT_RANK = 0.75;
/** A landmark must be brighter than this share of the frame (lit, not lost in shadow). */
export const LANDMARK_RANK = 0.5;
/** In isometric, a landmark stands at least this many times the hero's height on screen. */
export const LANDMARK_HEIGHT = 2;

type Box = [number, number, number, number];

/** World screen pixels to camera pixels, for a camera looking at `center` (the same mapping as `viewSamples`). */
function toCamera(scene: Scene, camera: Camera, center: Cell): (x: number, y: number) => [number, number] {
  const [tw, th] = scene.tile;
  const cx = ((center.x - center.y) * tw) / 2;
  const cy = ((center.x + center.y) * th) / 2 + th / 2;
  return (x, y) => [(x - cx) * camera.zoom + camera.width / 2, (y - cy) * camera.zoom + camera.height / 2];
}

/** The centre of a cell's diamond in camera pixels. */
function cellPoint(scene: Scene, camera: Camera, center: Cell, cell: Cell): [number, number] {
  const [tw, th] = scene.tile;
  return toCamera(scene, camera, center)(((cell.x - cell.y) * tw) / 2, ((cell.x + cell.y) * th) / 2 + th / 2);
}

/** A piece's measured sprite box in camera pixels. */
function pieceBox(scene: Scene, camera: Camera, center: Cell, piece: Piece): Box | undefined {
  const box = screenBox(scene, piece);
  if (!box) return undefined;
  const at = toCamera(scene, camera, center);
  return [...at(box[0], box[1]), ...at(box[2], box[3])];
}

const onScreen = (camera: Camera, [l, t, r, b]: Box): boolean =>
  r > 0 && b > 0 && l < camera.width && t < camera.height;

function mean(frame: FrameLuma, [l, t, r, b]: Box): number | undefined {
  const x0 = Math.max(0, Math.floor(l));
  const y0 = Math.max(0, Math.floor(t));
  const x1 = Math.min(frame.width, Math.ceil(r));
  const y1 = Math.min(frame.height, Math.ceil(b));
  if (x1 <= x0 || y1 <= y0) return undefined;
  let sum = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) sum += frame.luma[y * frame.width + x]!;
  return sum / ((x1 - x0) * (y1 - y0));
}

/** Mean luma of every block of the frame, sorted, so a region can be ranked against the rest of the frame. */
function blockMeans(frame: FrameLuma, size: number): number[] {
  const means: number[] = [];
  for (let y = 0; y < frame.height; y += size) {
    for (let x = 0; x < frame.width; x += size) means.push(mean(frame, [x, y, x + size, y + size])!);
  }
  return means.sort((a, b) => a - b);
}

/** Share of the frame's blocks darker than `value`. */
function rank(sorted: readonly number[], value: number): number {
  let darker = 0;
  while (darker < sorted.length && sorted[darker]! < value) darker++;
  return darker / sorted.length;
}

const pct = (share: number) => `${Math.round(share * 100)}%`;
const keyOf = ({ x, y }: Cell) => `(${x},${y})`;

/**
 * The way forward is the brightest part of the frame: of the scene's own pieces tagged `exit` that the frame shows,
 * the brightest must outshine three quarters of the frame. Needs a rendered frame at the same camera.
 */
export function brightestExit(grid: Grid, camera: Camera, frame: FrameLuma | undefined): Finding[] {
  const scene = grid.scene;
  const exits = scene.pieces.filter((piece) => piece.tags.has('exit') && !piece.under);
  if (!exits.length) return [];
  if (!frame) {
    return [
      {
        check: 'lighting',
        id: 'lighting/unmeasured',
        severity: 'info',
        message: 'exit lighting not checked: pass --frame <png>, a render of the game at this camera',
        cells: exits.map(({ x, y }) => ({ x, y })),
        objects: exits.map((piece) => piece.key),
      },
    ];
  }
  const center = frameCenter(scene, camera);
  const size = Math.max(8, Math.round(scene.tile[1] * camera.zoom));
  const shown = exits
    .map((piece) => {
      const [x, y] = cellPoint(scene, camera, center, piece);
      return { piece, box: [x - size / 2, y - size / 2, x + size / 2, y + size / 2] as Box };
    })
    .filter(({ box }) => onScreen(camera, box));
  if (!shown.length) {
    return [
      {
        check: 'lighting',
        id: 'lighting/exit-off-frame',
        severity: 'info',
        message: `no exit is inside the frame around ${keyOf(center)}; lighting of the way forward not checked`,
        cells: exits.map(({ x, y }) => ({ x, y })),
        objects: exits.map((piece) => piece.key),
      },
    ];
  }
  const blocks = blockMeans(frame, size);
  const ranked = shown
    .map(({ piece, box }) => ({ piece, rank: rank(blocks, mean(frame, box)!) }))
    .sort((a, b) => b.rank - a.rank);
  const best = ranked[0]!;
  if (best.rank >= EXIT_RANK) return [];
  return [
    {
      check: 'lighting',
      id: 'lighting/exit-dark',
      severity: 'medium',
      message: `the brightest exit, ${keyOf(best.piece)}, is brighter than only ${pct(best.rank)} of the frame; light the way forward brightest (above ${pct(EXIT_RANK)}) and leave dead ends darker`,
      cells: ranked.map(({ piece }) => ({ x: piece.x, y: piece.y })),
      objects: ranked.map(({ piece }) => piece.key),
    },
  ];
}

/**
 * Landmarks (pieces tagged `landmark`; `gm maps check` asks for one per area at layout time) are inside the camera's
 * frame, stand at least twice the hero's height on screen, and are lit (brighter than half the frame) when a rendered
 * frame is given.
 */
export function landmarks(
  grid: Grid,
  camera: Camera,
  frame: FrameLuma | undefined,
  characterHeight: number | undefined,
): Finding[] {
  const scene = grid.scene;
  const marks = scene.pieces.filter((piece) => piece.tags.has('landmark'));
  if (!marks.length) return [];
  const center = frameCenter(scene, camera);
  const blocks = frame ? blockMeans(frame, Math.max(8, Math.round(scene.tile[1] * camera.zoom))) : [];
  const findings: Finding[] = [];
  const unmeasured: Piece[] = [];
  for (const piece of marks) {
    const cell = [{ x: piece.x, y: piece.y }];
    const box = pieceBox(scene, camera, center, piece);
    const [x, y] = cellPoint(scene, camera, center, piece);
    if (!onScreen(camera, box ?? [x, y, x, y])) {
      findings.push({
        check: 'landmarks',
        id: 'landmarks/off-screen',
        severity: 'medium',
        message: `landmark ${piece.asset} at ${keyOf(piece)} is outside the frame around ${keyOf(center)}; the player should see it from the spawn`,
        cells: cell,
        objects: [piece.key],
      });
      continue;
    }
    if (!box) {
      unmeasured.push(piece);
      continue;
    }
    const height = (box[3] - box[1]) / camera.zoom;
    if (characterHeight && height < LANDMARK_HEIGHT * characterHeight) {
      findings.push({
        check: 'landmarks',
        id: 'landmarks/small',
        severity: 'medium',
        message: `landmark ${piece.asset} at ${keyOf(piece)} stands ${Math.round(height)} px, under ${LANDMARK_HEIGHT}x the hero's ${characterHeight} px; use a bigger piece or scale it up`,
        cells: cell,
        objects: [piece.key],
      });
    }
    if (frame) {
      const lit = mean(frame, box);
      const share = lit === undefined ? 0 : rank(blocks, lit);
      if (share < LANDMARK_RANK) {
        findings.push({
          check: 'landmarks',
          id: 'landmarks/dark',
          severity: 'medium',
          message: `landmark ${piece.asset} at ${keyOf(piece)} is brighter than only ${pct(share)} of the frame; put light on it`,
          cells: cell,
          objects: [piece.key],
        });
      }
    }
  }
  if (unmeasured.length || !characterHeight || !frame) {
    const missing = [
      ...(unmeasured.length ? [`${unmeasured.map((piece) => piece.asset).join(', ')} has no measured sprite box`] : []),
      ...(!characterHeight ? ['pass --character-height <px> for the size check'] : []),
      ...(!frame ? ['pass --frame <png> for the lighting check'] : []),
    ];
    findings.push({
      check: 'landmarks',
      id: 'landmarks/unmeasured',
      severity: 'info',
      message: `landmark size or light not fully checked: ${missing.join('; ')}`,
      cells: unmeasured.map(({ x, y }) => ({ x, y })),
      objects: unmeasured.map((piece) => piece.key),
    });
  }
  return findings;
}
