import type { Box } from '@gm/sdk/motion';
import { boundary, checkSpace, type BoundaryEdge, type Cell } from '@gm/sdk/nav';
import { sceneItemAsset, type SceneDoc, type SceneFindings } from '@ogm/contracts/browser';

/*
 * The place the game is played in, as the creator drew it on the map: cells of one metre, by the items of the category
 * `map` in manifest.ts. What is drawn, what stops a player and what the editor is told all come from here.
 */
export interface Plan {
  /** Everything that can be stood on, were nothing on it. */
  cells: Cell[];
  /** Cells that are filled up. */
  walls: Cell[];
  /** Cells where the wall round the place is left out. */
  openings: Cell[];
  starts: Cell[];
  /** The cell of the drawing that lies in the middle of the world. */
  middle: Cell;
}

export const THICK = 0.25;
const key = ({ x, y }: Cell) => `${x},${y}`;
const ways = { xMin: [-1, 0], xMax: [1, 0], yMin: [0, -1], yMax: [0, 1] } as const;

export function planOf({ bounds, objects }: Pick<SceneDoc, 'bounds' | 'objects'>): Plan {
  const middle = { x: Math.floor((bounds?.width ?? 0) / 2), y: Math.floor((bounds?.height ?? 0) / 2) };
  const drawn = (...items: string[]) => {
    const cells = new Map<string, Cell>();
    for (const { pose, props } of Object.values(objects)) {
      const cell = { x: Math.round(pose.x) - middle.x, y: Math.round(pose.y) - middle.y };
      if (items.includes(String(props?.item))) cells.set(key(cell), cell);
    }
    return [...cells.values()];
  };
  return {
    cells: drawn('floor', 'wall', 'opening', 'start'),
    walls: drawn('wall'),
    openings: drawn('opening'),
    starts: drawn('start'),
    middle,
  };
}

const SIZE = 13;
const piece = (item: string, x: number, y: number) => [
  `${item}-${x}-${y}`,
  { asset: sceneItemAsset(item), layer: 'objects', pose: { x, y }, rotation: 0, props: { item } },
];

/** The room of a game nobody has drawn a place for, as the map would save it. */
export const DEFAULT_ROOM: SceneDoc = {
  ...{ schemaVersion: 1, game: 'game', scene: 'start', packAdapter: 'models-3d', hd2d: {} },
  bounds: { width: SIZE, height: SIZE },
  layers: { objects: { kind: 'objects', order: 0 } },
  objects: Object.fromEntries([
    ...Array.from({ length: SIZE * SIZE }, (_, index) => piece('floor', index % SIZE, Math.floor(index / SIZE))),
    piece('start', 3, 6),
    piece('start', 9, 6),
  ]),
};
export const DEFAULT_PLAN = planOf(DEFAULT_ROOM);

/** Why this place can't be played, and the cells that are to blame. */
export function findings({ cells, walls, openings, starts, middle }: Plan): SceneFindings {
  const inDrawing = (found: readonly Cell[], most: number) =>
    found.slice(0, most).map(({ x, y }) => ({ x: x + middle.x, y: y + middle.y }));
  const refuse = (refused: string, at: readonly Cell[] = []) => ({
    refused,
    at: inDrawing(at, 64),
    openings: inDrawing(openings, 16),
  });
  if (!cells.length) return refuse('empty');
  if (!starts.length) return refuse('no start');
  const filled = new Set(walls.map(key));
  const buried = starts.filter((start) => filled.has(key(start)));
  if (buried.length) return refuse('a wall is on the start', buried);
  /* The start is the way in, so this finds what nobody who starts here can get to. */
  const { cutOff } = checkSpace({ cells, blocked: walls, openings: starts.slice(0, 1) });
  return cutOff.length ? refuse('part of it is closed off', cutOff) : { openings: inDrawing(openings, 16) };
}

/** The sides of cells that are walled: all round the place, but not where an opening leads straight out. */
function walled({ cells, walls, openings }: Plan): BoundaryEdge[] {
  const ground = new Set(cells.map(key));
  const filled = new Set(walls.map(key));
  const open = new Set(openings.map(key));
  const isStraight = ({ cell: { x, y }, edge }: BoundaryEdge) => {
    const behind = key({ x: x - ways[edge][0], y: y - ways[edge][1] });
    return ground.has(behind) && !filled.has(behind);
  };
  const sides = boundary(cells).filter(({ cell }) => !filled.has(key(cell)));
  const straight = new Set(sides.filter((side) => open.has(key(side.cell)) && isStraight(side)));
  const leads = new Set([...straight].map(({ cell }) => key(cell)));
  return sides.filter((side) => {
    const cell = key(side.cell);
    return !open.has(cell) || (leads.has(cell) && !straight.has(side));
  });
}

/**
 * Everything solid. The scene draws these boxes and `slide` stops at them, so a wall is never only a picture. A wall
 * stands outside its cells: in a passage of one cell there is room for a player.
 */
export function solidBoxes(plan: Plan): Box[] {
  const sides = walled(plan);
  const known = new Set(sides.map(({ cell, edge }) => key(cell) + edge));
  const ground = new Set(plan.cells.map(key));
  /* Sides in one line are one box. */
  const lines = new Map<string, { edge: BoundaryEdge['edge']; across: number; along: number[] }>();
  for (const { cell, edge } of sides) {
    const across = ways[edge][0] ? cell.x : cell.y;
    const line = lines.get(`${edge}${across}`) ?? { edge, across, along: [] };
    line.along.push(ways[edge][0] ? cell.y : cell.x);
    lines.set(`${edge}${across}`, line);
  }
  const boxes = plan.walls.map(({ x, y }): Box => ({ x, y, width: 1, height: 1 }));
  for (const { edge, across, along } of lines.values()) {
    const [dx, dy] = ways[edge];
    const at = across + (dx + dy) * (0.5 + THICK / 2);
    along.sort((a, b) => a - b);
    for (let first = 0, last = 0; first < along.length; first = last) {
      while (last < along.length && along[last] === along[first]! + last - first) last += 1;
      let from = along[first]! - 0.5;
      let to = along[last - 1]! + 0.5;
      if (dx) {
        boxes.push({ x: at, y: (from + to) / 2, width: THICK, height: to - from });
        continue;
      }
      /* Round a corner of the place the wall goes on, unless the next cell lies there. */
      const turns = (x: number, side: 'xMin' | 'xMax') =>
        known.has(key({ x, y: across }) + side) && !ground.has(key({ x: x + ways[side][0], y: across + dy }));
      if (turns(along[first]!, 'xMin')) from -= THICK;
      if (turns(along[last - 1]!, 'xMax')) to += THICK;
      boxes.push({ x: (from + to) / 2, y: at, width: to - from, height: THICK });
    }
  }
  return boxes;
}

/** Whether a point of the world is over one of the cells. */
export const isOver = ({ cells }: Plan, x: number, y: number) =>
  cells.some((cell) => cell.x === Math.round(x) && cell.y === Math.round(y));

/** How far the place goes from the middle of the world, for a camera that shows all of it. */
export const reach = ({ cells }: Plan) => Math.max(...cells.flatMap(({ x, y }) => [Math.abs(x), Math.abs(y)]), 3) + 0.5;
