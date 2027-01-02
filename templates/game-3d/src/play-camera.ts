import type { Insets, Vec3 } from '@ogm/contracts';
import { OrthographicCamera, type Camera } from 'three';

import { PLAYER_GROUND_Y } from './game.js';
import { WALL_HEIGHT } from './place-view.js';
import { THICK, type Plan } from './plan.js';

/*
 * The camera while the game is played: as close to the place as the screen allows, with the player always in the picture
 * and the place clear of the buttons the host lays over the corners. A place too big for that is shown in part, and the
 * picture moves along with the player.
 *
 * Points on the picture are in metres from the middle of the world, or in CSS pixels, both to the right and down.
 */
type Point = readonly [right: number, down: number];

/** What the host lays over the corners of every screen (skills/gm-ui-hud, "Layout"): on the left or the right, at the
 * top or the bottom, width and height. */
const CORNERS = [
  [1, 1, 80, 80],
  [-1, 1, 140, 80],
  [1, -1, 140, 200],
  [-1, -1, 140, 200],
] as const;
const MARGIN = 4;
/** A metre is never smaller than this many pixels, and no less than this part of the height of the screen. */
const SMALLEST = { pixels: 26, height: 1 / 20 };
/** Nor is it ever bigger than this part of the short side. */
const BIGGEST = 1 / 6;

/* The camera looks along (-1, -1, -1), as the rig of the view `fixed` does. */
const onPicture = (x: number, z: number): Point => [(x - z) / Math.SQRT2, (x + z) / Math.sqrt(6)];
/** How far up the picture something goes that is a metre high. */
const UP = 2 / Math.sqrt(6);

const turn = (a: Point, b: Point, c: Point) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

/** The corners of the smallest shape without a dent that holds all the points, in order. */
function outline(points: readonly Point[]): Point[] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (from: readonly Point[]) => {
    const line: Point[] = [];
    for (const point of from) {
      while (line.length > 1 && turn(line.at(-2)!, line.at(-1)!, point) <= 0) line.pop();
      line.push(point);
    }
    return line.slice(0, -1);
  };
  return [...half(sorted), ...half(sorted.reverse())];
}

/** The point itself when it is inside the outline, else the nearest one on it. */
function nearest(shape: readonly Point[], point: Point): Point {
  let best = point;
  let distance = Infinity;
  let isInside = true;
  shape.forEach((a, index) => {
    const b = shape[(index + 1) % shape.length]!;
    if (turn(a, b, point) >= 0) return;
    isInside = false;
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const along = ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / (dx * dx + dy * dy);
    const part = Math.max(0, Math.min(1, along));
    const on: Point = [a[0] + part * dx, a[1] + part * dy];
    const away = Math.hypot(point[0] - on[0], point[1] - on[1]);
    if (away < distance) [best, distance] = [on, away];
  });
  return isInside ? point : best;
}

interface Screen {
  width: number;
  height: number;
  safe: Insets;
}

/** Where the middle of the world goes so that the shape is clear of the edges and corners, or nothing if it can't be. */
function placed(shape: readonly Point[], { width, height, safe }: Screen): Point | undefined {
  const [xs, ys] = [shape.map(([x]) => x), shape.map(([, y]) => y)];
  const left = safe.left + MARGIN - Math.min(...xs);
  const top = safe.top + MARGIN - Math.min(...ys);
  const roomX = width - safe.right - MARGIN - Math.max(...xs) - left;
  const roomY = height - safe.bottom - MARGIN - Math.max(...ys) - top;
  if (roomX < 0 || roomY < 0) return undefined;

  /* The shape is clear of a corner when a straight line goes between the two. */
  const corners = CORNERS.map(([sideX, sideY, w, h]) => {
    const x = sideX > 0 ? safe.left + Math.min(w, width / 3) : width - safe.right - Math.min(w, width / 3);
    const y = sideY > 0 ? safe.top + Math.min(h, height / 2) : height - safe.bottom - Math.min(h, height / 2);
    return Array.from({ length: 13 }, (_, step) => {
      const across = sideX * Math.cos((step * Math.PI) / 24);
      const down = sideY * Math.sin((step * Math.PI) / 24);
      const least = Math.min(...shape.map((point) => point[0] * across + point[1] * down));
      return { across, down, least: least - x * across - y * down };
    });
  });
  const isClear = (x: number, y: number) =>
    corners.every((lines) => lines.some(({ across, down, least }) => least + x * across + y * down >= 0));

  const STEPS = 24;
  let best: Point | undefined;
  let distance = Infinity;
  for (let i = 0; i <= STEPS; i += 1)
    for (let j = 0; j <= STEPS; j += 1) {
      const [x, y] = [left + (roomX * i) / STEPS, top + (roomY * j) / STEPS];
      const away = Math.hypot(roomX * (i / STEPS - 0.5), roomY * (j / STEPS - 0.5));
      if (away < distance && isClear(x, y)) [best, distance] = [[x, y], away];
    }
  return best;
}

/** How big a metre can be for the whole place to fit, and where the middle of the world is then. */
function fit(floor: readonly Point[], screen: Screen, smallest: number) {
  const at = (scale: number) => {
    /* Who stands at the back is drawn at the size that is used in the end, also where the place does not fit. */
    const high = WALL_HEIGHT * UP * Math.max(scale, smallest);
    const ground = floor.map(([x, y]): Point => [x * scale, y * scale]);
    return placed([...ground, ...ground.map(([x, y]): Point => [x, y - high])], screen);
  };
  let [low, high] = [0, Math.max(smallest, Math.min(screen.width, screen.height) * BIGGEST)];
  let middle: Point = [screen.width / 2, screen.height / 2];
  for (let round = 0; round < 12; round += 1) {
    const scale = (low + high) / 2;
    const found = at(scale);
    if (found) [low, middle] = [scale, found];
    else high = scale;
  }
  return { scale: low, middle };
}

export function createPlayCamera(plan: Plan) {
  let floor: Point[] = [];
  let screen: Screen = { width: 1, height: 1, safe: { top: 0, right: 0, bottom: 0, left: 0 } };
  let fitted: (ReturnType<typeof fit> & { smallest: number }) | undefined;
  const players = new WeakMap<Camera, () => Vec3>();

  const setPlan = ({ cells }: Plan) => {
    const far = 0.5 + THICK;
    const corners = (cells.length ? cells : [{ x: 0, y: 0 }]).flatMap(({ x, y }) =>
      [-far, far].flatMap((dx) => [-far, far].map((dz) => onPicture(x + dx, y + dz))),
    );
    floor = outline(corners);
    fitted = undefined;
  };
  setPlan(plan);

  return {
    setPlan,
    resize(width: number, height: number, safe: Insets) {
      if (width <= 0 || height <= 0) return;
      screen = { width, height, safe };
      fitted = undefined;
    },
    /** Whose game the camera shows. */
    attach: (camera: Camera, position: () => Vec3) => void players.set(camera, position),
    /** Points the camera for the player as he stands now. */
    frame(camera: Camera): Camera {
      const player = players.get(camera);
      if (!(camera instanceof OrthographicCamera) || !player) return camera;
      const { width, height, safe } = screen;
      if (!fitted) {
        const smallest = Math.max(SMALLEST.pixels, height * SMALLEST.height);
        fitted = { ...fit(floor, screen, smallest), smallest };
      }
      const scale = Math.max(fitted.scale, fitted.smallest);
      const [x, y, z] = player();
      const feet = onPicture(x, z);
      /* He goes over the screen as he would if all of the place were on it, and the place moves under him by the rest.
         Once he is outside, he stays at the edge. Where all of it fits, nothing moves before that. */
      const on = nearest(floor, feet);
      const shownX = fitted.middle[0] + on[0] * fitted.scale;
      const head = (y - PLAYER_GROUND_Y + WALL_HEIGHT) * UP * scale;
      const shownY = Math.max(fitted.middle[1] + on[1] * fitted.scale, safe.top + head);

      const right = (feet[0] - (shownX - width / 2) / scale) * Math.SQRT2;
      const down = (feet[1] - (shownY - height / 2) / scale) * Math.sqrt(6);
      camera.position.set(10 + (down + right) / 2, 10, 10 + (down - right) / 2);
      camera.left = -width / 2 / scale;
      camera.right = width / 2 / scale;
      camera.top = height / 2 / scale;
      camera.bottom = -height / 2 / scale;
      camera.near = -200; // A big place also goes on behind the camera.
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      return camera;
    },
  };
}
