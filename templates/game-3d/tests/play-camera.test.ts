import type { SceneDoc } from '@ogm/contracts';
import { createRig, type ThreeCameraRig } from '@gm/sdk/camera';
import { Scene } from 'three';
import { describe, expect, it } from 'vitest';

import { manifest } from '../src/manifest.js';
import { createPlayCamera } from '../src/play-camera.js';
import { DEFAULT_PLAN, planOf, type Plan } from '../src/plan.js';
import { drawn } from './drawn.js';

const SCREENS = { sideways: [844, 390], upright: [390, 844], tablet: [1180, 820], 'small phone': [568, 320] } as const;
type Size = readonly [number, number];
const bare = { top: 0, right: 0, bottom: 0, left: 0 };

const shapes = manifest
  .editorCategories!.find(({ id }) => id === 'map')!
  .subcategories.flatMap((one) => (one.kind === 'scenes' ? (one.starts?.shapes ?? []) : []));
/* As the map saves a shape: in the middle of a drawing that is bigger. */
const placeOf = (rows: readonly string[]): Plan =>
  planOf({ ...drawn(rows), bounds: { width: 16, height: 16 } } as SceneDoc);
const PLACES: Record<string, Plan> = {
  'the first room': DEFAULT_PLAN,
  ...Object.fromEntries(shapes.map(({ id, rows }) => [id, placeOf(rows)])),
};
const BIG = placeOf(Array.from({ length: 40 }, () => 's'.padEnd(40, '#')));

/** The picture of a player at a point of the ground, in pixels of the screen. */
function look(plan: Plan, [width, height]: Size, safe = bare) {
  const playCamera = createPlayCamera(plan);
  playCamera.resize(width, height, safe);
  const rig = createRig(manifest.view, '3d', { three: { scene: new Scene() } }) as ThreeCameraRig;
  let player: [number, number, number] = [0, 1, 0];
  playCamera.attach(rig.camera, () => player);
  rig.attach({ position: () => player }, 0);
  const see = (x: number, z: number, jump = 0) => {
    player = [x, 1 + jump, z];
    rig.update(1 / 60, { playerIndex: 0, tick: 0, source: 'touch', actions: {} });
    playCamera.frame(rig.camera);
    return (px: number, py: number, pz: number) => {
      const at = rig.worldToScreen([px, py, pz])!;
      return { x: at.x * width, y: at.y * height };
    };
  };
  return { playCamera, see };
}

/** Is a point under the buttons of the host, or off the screen? */
const isHidden = ({ x, y }: { x: number; y: number }, [width, height]: Size, safe = bare) => {
  const [left, right] = [x - safe.left, width - safe.right - x];
  const [top, bottom] = [y - safe.top, height - safe.bottom - y];
  const [third, half] = [width / 3, height / 2];
  return (
    Math.min(left, right, top, bottom) < 0 ||
    (top < 80 && (left < 80 || right < Math.min(140, third))) ||
    (bottom < Math.min(200, half) && Math.min(left, right) < Math.min(140, third))
  );
};

/** How much of the screen's width and height the walls of a place go over. */
function room(plan: Plan, size: Size, safe = bare) {
  const at = look(plan, size, safe).see(plan.starts[0]!.x, plan.starts[0]!.y);
  const points = plan.cells.flatMap(({ x, y }) =>
    [-0.75, 0.75].flatMap((dx) => [-0.75, 0.75].flatMap((dz) => [0, 2].map((up) => at(x + dx, up, y + dz)))),
  );
  const span = (values: number[]) => Math.max(...values) - Math.min(...values);
  return { points, width: span(points.map(({ x }) => x)), height: span(points.map(({ y }) => y)) };
}

describe('the camera in play', () => {
  it('fills a phone held sideways with the hall', () => {
    const size = SCREENS.sideways;
    const { points, height } = room(PLACES.hall!, size);
    expect(height).toBeGreaterThanOrEqual(0.6 * size[1]);
    expect(points.filter((point) => isHidden(point, size))).toEqual([]);
  });

  /* There the message bar takes 68 pixels from the bottom, and the bar at the top lies over the game. */
  it('shows all of the hall in the editor on a phone held sideways', () => {
    const [size, safe] = [[844, 322] as const, { ...bare, top: 66 }];
    const { points, height } = room(PLACES.hall!, size, safe);
    expect(height).toBeGreaterThanOrEqual(0.6 * 390);
    expect(points.filter((point) => isHidden(point, size, safe))).toEqual([]);
  });

  /* Before, the picture was always 20 metres high. */
  it.each(Object.entries(SCREENS))('comes no less close than before: %s', (_, size) => {
    for (const plan of [...Object.values(PLACES), BIG]) {
      const at = look(plan, size).see(0, 0);
      expect(at(0, 0, 0).y - at(0, 1, 0).y).toBeGreaterThanOrEqual((size[1] / 20) * Math.sqrt(2 / 3) - 0.01);
    }
  });

  it.each(Object.entries(SCREENS))('keeps the player clear of edges and buttons wherever he walks: %s', (_, size) => {
    for (const safe of [bare, { top: 20, right: 47, bottom: 21, left: 47 }])
      for (const [name, plan] of Object.entries({ ...PLACES, big: BIG })) {
        const { see } = look(plan, size, safe);
        /* Out of the opening as well, as far as he likes. */
        const outside = [-60, 60].flatMap((far) => [
          { x: far, y: 0 },
          { x: 0, y: far },
        ]);
        for (const { x, y } of [...plan.cells, ...outside]) {
          const at = see(x, y);
          for (const up of [0, 1.9]) expect(isHidden(at(x, up, y), size, safe), `${name} ${x},${y}`).toBe(false);
        }
      }
  });

  it('keeps a player in the picture who jumps at the back wall', () => {
    const { x, y } = PLACES.hall!.cells[0]!;
    const at = look(PLACES.hall!, SCREENS.sideways).see(x, y, 4);
    expect(at(x, 5.9, y).y).toBeGreaterThanOrEqual(0);
  });

  it('stands still in a place that fits, and moves without a jump in one that does not', () => {
    const still = look(PLACES.hall!, SCREENS.sideways).see;
    const [first, last] = [PLACES.hall!.cells[0]!, PLACES.hall!.cells.at(-1)!];
    const [from, to] = [still(first.x, first.y)(0, 0, 0), still(last.x, last.y)(0, 0, 0)];
    expect(from.x).toBeCloseTo(to.x);
    expect(from.y).toBeCloseTo(to.y);
    const { see } = look(PLACES['the first room']!, SCREENS.upright);
    for (let x = -12; x < 12; x += 0.1) {
      const [before, after] = [see(x, 0)(0, 0, 0), see(x + 0.1, 0)(0, 0, 0)];
      expect(Math.hypot(after.x - before.x, after.y - before.y)).toBeLessThan(0.11 * 43);
    }
  });

  it('follows a turn of the phone and another place', () => {
    const { playCamera, see } = look(PLACES.hall!, SCREENS.upright);
    see(-6, 0);
    playCamera.resize(...SCREENS.sideways, bare);
    const turned = look(PLACES.hall!, SCREENS.sideways).see(-6, 0)(0, 0, 0);
    const size = SCREENS.upright;
    const now = see(-6, 0)(0, 0, 0);
    /* `see` counts in pixels of the screen it was made with. */
    expect((now.x / size[0]) * 844).toBeCloseTo(turned.x);
    expect((now.y / size[1]) * 390).toBeCloseTo(turned.y);
    playCamera.setPlan(BIG);
    expect(see(-6, 0)(0, 0, 0)).not.toEqual(now);
  });
});
