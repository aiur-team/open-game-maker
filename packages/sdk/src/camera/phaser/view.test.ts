import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

import type Phaser from 'phaser';
import { expect, it, vi } from 'vitest';

import { createPhaserView } from './view.js';

/* Phaser's own camera, so the sums are checked against what it really draws. Loading it tries out a canvas, which jsdom lacks. */
vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
  fillRect: () => {},
  putImageData: () => {},
  getImageData: () => null,
} as never);
const require = createRequire(import.meta.url);
const Camera = require(
  join(dirname(require.resolve('phaser/package.json')), 'src/cameras/2d/Camera.js'),
) as typeof Phaser.Cameras.Scene2D.Camera;
type Drawn = Phaser.Cameras.Scene2D.Camera & {
  preRender(): void;
  matrix: Phaser.GameObjects.Components.TransformMatrix;
};

function setup() {
  const camera = new Camera(0, 0, 400, 300) as Drawn;
  camera.setBounds(0, 0, 600, 400);
  camera.setZoom(2).setScroll(100, 50);
  const player = { x: 300, y: 200 };
  camera.startFollow(player as Phaser.GameObjects.GameObject & typeof player);
  camera.setScroll(100, 50);
  const restore = vi.fn();
  return { camera, player, restore, show: createPhaserView(camera, restore) };
}
/** Where a point of the level is, in shares of the frame. */
function onScreen(camera: Drawn, x: number, y: number): [number, number] {
  camera.preRender();
  const at = camera.matrix.transformPoint(x, y);
  return [at.x / camera.width, at.y / camera.height];
}

it('zooms and scrolls as far as the view says, past the bounds and away from whom it follows', () => {
  const { camera, show } = setup();
  show({ pan: [0.25, 0], zoom: 2 });
  camera.preRender();
  expect([camera.zoom, camera.scrollX, camera.scrollY]).toEqual([4, 75, 50]);
  show({ pan: [3, 0], zoom: 1 });
  camera.preRender();
  expect([camera.zoom, camera.scrollX]).toEqual([2, -500]);
});

it.each([0.5, 0, 1])('puts a point where the view says, with the camera origin at %s', (origin) => {
  const { camera, show } = setup();
  camera.stopFollow();
  camera.setOrigin(origin);
  const before = onScreen(camera, 260, 170);
  show({ pan: [0.4, -0.7], zoom: 2.5 });
  const [x, y] = onScreen(camera, 260, 170);
  expect(x).toBeCloseTo(0.5 + (before[0] - 0.5) * 2.5 + 0.4, 6);
  expect(y).toBeCloseTo(0.5 + (before[1] - 0.5) * 2.5 - 0.7, 6);
});

it('puts everything back at home, once, and lets the game follow again', () => {
  const { camera, show, restore } = setup();
  const home = { pan: [0, 0], zoom: 1 } as const;
  show(home);
  expect(restore).not.toHaveBeenCalled();
  show({ pan: [0.25, 0.1], zoom: 2 });
  show({ pan: [0.5, 0.1], zoom: 3 });
  restore.mockImplementation(() => {
    expect([camera.zoom, camera.scrollX, camera.scrollY, camera.useBounds]).toEqual([2, 100, 50, true]);
    camera.startFollow({ x: 300, y: 200 } as Phaser.GameObjects.GameObject & { x: number; y: number });
  });
  show(home);
  show(home);
  expect(restore).toHaveBeenCalledOnce();
  expect([camera.scrollX, camera.scrollY]).toEqual([100, 50]);
  expect(camera.getBounds()).toMatchObject({ x: 0, y: 0, width: 600, height: 400 });
});
