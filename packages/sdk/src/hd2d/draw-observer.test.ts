import { EventEmitter } from 'node:events';

import type Phaser from 'phaser';
import { Camera, Scene, type WebGLRenderer } from 'three';
import { afterEach, expect, it, vi } from 'vitest';

import { observeHd2dDraw } from './draw-observer.js';

function canvasInViewport() {
  const canvas = document.createElement('canvas');
  canvas.getBoundingClientRect = () => DOMRect.fromRect({ width: 320, height: 180 });
  document.body.append(canvas);
  return canvas;
}

afterEach(() => document.body.replaceChildren());

it('observes only the final target scene draw after nested Three passes', () => {
  const scene = new Scene();
  const other = new Scene();
  const camera = new Camera();
  const order: string[] = [];
  let renderTarget: object | null = null;
  const original = vi.fn((renderScene: Scene) => {
    if (renderScene === scene) {
      order.push('start');
      renderer.render(other, camera);
      order.push('composited');
    }
  });
  const canvas = canvasInViewport();
  const renderer = {
    render: original,
    getRenderTarget: () => renderTarget,
    domElement: canvas,
  } as unknown as WebGLRenderer;
  const stop = observeHd2dDraw({ three: { renderer, scene, camera } }, () => order.push('captured'));

  renderer.render(other, camera);
  renderer.render(scene, new Camera());
  renderTarget = {};
  renderer.render(scene, camera);
  expect(order).not.toContain('captured');
  canvas.style.display = 'none';
  renderTarget = null;
  renderer.render(scene, camera);
  expect(order).not.toContain('captured');
  canvas.style.display = '';
  order.length = 0;
  renderTarget = null;
  renderer.render(scene, camera);
  expect(order).toEqual(['start', 'composited', 'captured']);

  stop();
  expect(renderer.render).toBe(original);
  order.length = 0;
  renderer.render(scene, camera);
  expect(order).not.toContain('captured');
});

it('does not call a stopped Three observer hidden under a newer render wrapper', () => {
  const scene = new Scene();
  const camera = new Camera();
  const callback = vi.fn();
  const renderer = {
    render: vi.fn(),
    getRenderTarget: () => null,
    domElement: canvasInViewport(),
  } as unknown as WebGLRenderer;
  const stop = observeHd2dDraw({ three: { renderer, scene, camera } }, callback);
  const observed = renderer.render;
  renderer.render = (nextScene, nextCamera) => observed.call(renderer, nextScene, nextCamera);
  stop();
  renderer.render(scene, camera);
  expect(callback).not.toHaveBeenCalled();
});

it('observes Phaser after the linked scene and the complete game have rendered', () => {
  const sceneEvents = new EventEmitter();
  const gameEvents = new EventEmitter();
  const scene = {
    sys: { events: sceneEvents },
    game: { events: gameEvents, canvas: canvasInViewport() },
  } as unknown as Phaser.Scene;
  const callback = vi.fn();
  const stop = observeHd2dDraw({ phaser: { scene } }, callback);
  gameEvents.emit('postrender');
  expect(callback).not.toHaveBeenCalled();
  sceneEvents.emit('render');
  expect(callback).not.toHaveBeenCalled();
  gameEvents.emit('postrender');
  expect(callback).toHaveBeenCalledOnce();
  gameEvents.emit('postrender');
  expect(callback).toHaveBeenCalledOnce();
  stop();
  sceneEvents.emit('render');
  gameEvents.emit('postrender');
  expect(callback).toHaveBeenCalledOnce();
});
