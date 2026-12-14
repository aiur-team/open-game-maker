import type { Grid } from './grid.js';
import { DRESSING, GROUND, cellKey, type Camera, type Cell, type Finding, type Piece } from './model.js';
import { frameCenter, viewSamples } from './view.js';

export interface PlacementOptions {
  /** Fewest dressing props per 10 floor cells before the scene reads as bare. */
  minDensity: number;
  camera: Camera;
}

const BLOCK = 6;

/** Sorted unique values form an even progression with a step of at least 2 (a planted grid, not a cluster). */
function even(values: readonly number[]): boolean {
  const sorted = [...new Set(values)].sort((a, b) => a - b);
  if (sorted.length < 2) return true;
  const step = sorted[1]! - sorted[0]!;
  return step >= 2 && sorted.every((value, i) => i === 0 || value - sorted[i - 1]! === step);
}

function lattice(pieces: readonly Piece[]): boolean {
  if (pieces.length < 6) return false;
  const xs = pieces.map((piece) => piece.x);
  const ys = pieces.map((piece) => piece.y);
  const slots = new Set(xs).size * new Set(ys).size;
  return even(xs) && even(ys) && new Set(pieces.map(cellKey)).size >= 0.8 * slots;
}

const TREE = /(?<!s)tree|(?<!s)pine|oak|birch|spruce|fir\b|palm|willow|maple|conifer/i;
/** Fewest trees in one line before it reads as planted. */
const LINE = 5;
const DIRECTIONS: readonly (readonly [number, number])[] = [
  [1, 0],
  [0, 1],
  [1, 1],
  [1, -1],
];

/** Single-file runs of LINE+ trees at an even step along a row, column or diagonal: a planted line, not a wood. */
function treeLines(trees: readonly Piece[]): Piece[][] {
  const at = new Map(trees.map((tree) => [cellKey(tree), tree]));
  const get = (x: number, y: number) => at.get(`${x},${y}`);
  const lines: Piece[][] = [];
  for (const tree of trees)
    for (const [dx, dy] of DIRECTIONS)
      for (let step = 1; step <= 3; step++) {
        if (get(tree.x - dx * step, tree.y - dy * step)) continue;
        const run: Piece[] = [];
        for (let next: Piece | undefined = tree; next; next = get(next.x + dx * step, next.y + dy * step))
          run.push(next);
        if (run.length < LINE) continue;
        // A run inside a dense wood has trees beside it; a planted line stands alone.
        const flanked = run.filter((p) => get(p.x - dy, p.y + dx) || get(p.x + dy, p.y - dx)).length;
        if (flanked <= run.length / 3) lines.push(run);
      }
  // A step-2 line also holds a step-4 line; report each set of trees once, as its longest run.
  return lines.filter(
    (run) => !lines.some((other) => other.length > run.length && run.every((piece) => other.includes(piece))),
  );
}

/** Dressing looks grown, not stamped: dense enough, never on a lattice unless formal, grounded, and no void in frame. */
export function naturalPlacement(grid: Grid, options: PlacementOptions): Finding[] {
  const findings: Finding[] = [];
  const pieces = grid.scene.pieces;
  // Density is judged on the scene's own maps; a surround drawn beneath only closes the frame.
  const own = pieces.filter((piece) => !piece.under);
  const floor = new Set(own.filter((piece) => GROUND.has(piece.role)).map(cellKey));
  const dressing = own.filter((piece) => DRESSING.has(piece.role));
  const density = floor.size ? (dressing.length * 10) / floor.size : 0;
  if (density < options.minDensity) {
    findings.push({
      check: 'natural-placement',
      id: 'natural-placement/sparse',
      severity: 'medium',
      message: `${dressing.length} props over ${floor.size} floor cells is ${density.toFixed(2)} per 10 cells; dress it to at least ${options.minDensity}`,
      cells: [],
      objects: [],
    });
  }
  const xs = own.map((piece) => piece.x);
  const ys = own.map((piece) => piece.y);
  const bare: Cell[][] = [];
  for (let y0 = Math.min(...ys); y0 <= Math.max(...ys); y0 += BLOCK) {
    for (let x0 = Math.min(...xs); x0 <= Math.max(...xs); x0 += BLOCK) {
      const cells: Cell[] = [];
      for (let y = y0; y < y0 + BLOCK; y++) for (let x = x0; x < x0 + BLOCK; x++) cells.push({ x, y });
      const ground = cells.filter((cell) => floor.has(cellKey(cell)));
      const dressed = cells.some((cell) => grid.at(cell).some((p) => !p.under && !GROUND.has(p.role)));
      if (ground.length >= (BLOCK * BLOCK * 2) / 3 && !dressed) bare.push(ground);
    }
  }
  if (bare.length) {
    findings.push({
      check: 'natural-placement',
      id: 'natural-placement/bare-patch',
      severity: 'low',
      message: `${bare.length} ${BLOCK}x${BLOCK} patch(es) hold ground and nothing else, from ${bare
        .slice(0, 8)
        .map((cells) => `(${cells[0]!.x},${cells[0]!.y})`)
        .join(' ')}${bare.length > 8 ? ' …' : ''}`,
      cells: bare.flat(),
      objects: [],
    });
  }
  const groups = new Map<string, Piece[]>([['all props', dressing]]);
  for (const piece of dressing) groups.set(piece.asset, [...(groups.get(piece.asset) ?? []), piece]);
  const reported = new Set<string>();
  for (const [name, group] of groups) {
    const informal = group.filter((piece) => !piece.tags.has('formal'));
    const id = informal.map(cellKey).sort().join(' ');
    if (!lattice(informal) || reported.has(id)) continue;
    reported.add(id);
    findings.push({
      check: 'natural-placement',
      id: 'natural-placement/grid',
      severity: 'medium',
      message: `${informal.length} ${name === 'all props' ? 'props' : name} sit on a regular grid; cluster and vary them, or tag them formal`,
      cells: informal.map((piece) => ({ x: piece.x, y: piece.y })),
      objects: informal.map((piece) => piece.key),
    });
  }
  const trees = dressing.filter((piece) => TREE.test(piece.asset) && !piece.tags.has('formal'));
  for (const run of treeLines(trees)) {
    findings.push({
      check: 'natural-placement',
      id: 'natural-placement/tree-line',
      severity: 'high',
      message: `${run.length} trees stand in a straight line from (${run[0]!.x},${run[0]!.y}); scatter them into an uneven wood that thickens away from the edge, or tag them formal`,
      cells: run.map((piece) => ({ x: piece.x, y: piece.y })),
      objects: run.map((piece) => piece.key),
    });
  }
  const species = new Map<string, number>();
  for (const tree of trees) species.set(tree.asset, (species.get(tree.asset) ?? 0) + 1);
  const [top, count] = [...species].sort((a, b) => b[1] - a[1])[0] ?? ['', 0];
  if (trees.length >= 8 && count >= 0.75 * trees.length) {
    findings.push({
      check: 'natural-placement',
      id: 'natural-placement/repeated-species',
      severity: 'medium',
      message: `${count} of ${trees.length} trees are ${top}; mix in other species and sizes`,
      cells: [],
      objects: trees.filter((tree) => tree.asset === top).map((tree) => tree.key),
    });
  }
  const voids = pieces.filter(
    (piece) => !GROUND.has(piece.role) && piece.role !== 'roof' && !grid.floor.has(cellKey(piece)),
  );
  if (voids.length) {
    findings.push({
      check: 'natural-placement',
      id: 'natural-placement/over-void',
      severity: 'high',
      message: `${voids.length} piece(s) stand on cells with no ground under them`,
      cells: voids.map((piece) => ({ x: piece.x, y: piece.y })),
      objects: voids.map((piece) => piece.key),
    });
  }
  const floating = pieces.filter((piece) => piece.elevation > 0 && piece.role !== 'roof');
  if (floating.length) {
    findings.push({
      check: 'natural-placement',
      id: 'natural-placement/floating',
      severity: 'medium',
      message: `${floating.length} non-roof piece(s) are lifted off the ground`,
      cells: floating.map((piece) => ({ x: piece.x, y: piece.y })),
      objects: floating.map((piece) => piece.key),
    });
  }
  const center = frameCenter(grid.scene, options.camera);
  const edge = new Map<string, Cell>();
  for (const cell of viewSamples(grid.scene, options.camera, center)) {
    if (!grid.floor.has(cellKey(cell))) edge.set(cellKey(cell), cell);
  }
  if (edge.size) {
    findings.push({
      check: 'natural-placement',
      id: 'natural-placement/edge-in-frame',
      severity: 'high',
      message: `the ${options.camera.width}x${options.camera.height} frame at zoom ${options.camera.zoom} around (${center.x},${center.y}) shows ${edge.size} cell(s) of void past the map edge`,
      cells: [...edge.values()],
      objects: [],
    });
  }
  return findings;
}
