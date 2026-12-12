import type Phaser from 'phaser';
import { describe, expect, it, vi } from 'vitest';

import { createParticles } from './create.js';

vi.mock('./textures.js', () => ({
  LEAF_SIZE: 3,
  MOTE_SIZE: 16,
  leafCanvas: () => ({}),
  moteCanvas: () => ({}),
}));

function sceneWithZoom(zoom: number) {
  const images: { scale: number; visible: boolean }[] = [];
  const camera = {
    id: 1,
    zoomX: zoom,
    zoomY: zoom,
    visible: true,
    alpha: 1,
    get zoom() {
      return (this.zoomX + this.zoomY) / 2;
    },
    set zoom(value: number) {
      this.zoomX = this.zoomY = value;
    },
    worldView: { x: 0, y: 0, width: 1000, height: 900 },
  };
  const cameras = [camera];
  const layers: { cameraFilter: number }[] = [];
  const scene = {
    cameras: { main: camera, cameras },
    textures: { addCanvas: () => ({ setFilter() {} }), remove() {} },
    add: {
      layer: () => {
        let children = 0;
        const layer = {
          cameraFilter: 0,
          willRender(view: { id: number }) {
            return children > 0 && (this.cameraFilter & view.id) === 0;
          },
          setDepth() {},
          add() {
            children += 1;
          },
          destroy() {},
        };
        layers.push(layer);
        return layer;
      },
    },
    make: {
      image: () => {
        const image = {
          scale: 0,
          visible: false,
          setBlendMode() {
            return this;
          },
          setVisible(value: boolean) {
            this.visible = value;
            return this;
          },
          setAlpha() {
            return this;
          },
          setTint() {
            return this;
          },
          setRotation() {
            return this;
          },
          setScale(value: number) {
            this.scale = value;
            return this;
          },
          setPosition() {
            return this;
          },
        };
        images.push(image);
        return image;
      },
    },
  };
  return { scene: scene as unknown as Phaser.Scene, camera: scene.cameras.main, cameras, images, layers };
}

describe('Phaser particles', () => {
  it.each([
    { scale: 64, zoom: 0.75, expectedTexelSize: 2 },
    { scale: 64, zoom: 1.5, expectedTexelSize: 4 },
    { scale: 8, zoom: 3, expectedTexelSize: 1 },
  ])('keeps leaf pixels visible and whole at scale $scale and zoom $zoom', ({ scale, zoom, expectedTexelSize }) => {
    const { scene, images } = sceneWithZoom(zoom);
    const particles = createParticles({ phaser: { scene, scale } });
    particles.emit('forest-leaves', { at: [0, 0, 0] });
    particles.update(0);

    const visible = images.filter((image) => image.visible);
    expect(visible.length).toBeGreaterThan(0);
    expect(visible.length).toBe(particles.drawn);
    for (const image of visible) {
      const screenTexelSize = image.scale * zoom;
      expect(screenTexelSize).toBeCloseTo(expectedTexelSize);
    }
    particles.dispose();
  });

  it('keeps existing leaves visible when the camera zoom changes', () => {
    const { scene, camera, images } = sceneWithZoom(1);
    const particles = createParticles({ phaser: { scene, scale: 8 } });
    particles.emit('forest-leaves', { at: [0, 0, 0] });
    particles.update(0);
    const first = images[0]!;
    expect(first.scale).toBeGreaterThan(0);

    camera.zoom = 3;
    particles.update(16);
    expect(images[0]).toBe(first);
    expect(first.visible).toBe(true);
    expect(first.scale * camera.zoom).toBeCloseTo(1);
    particles.dispose();
  });

  it('preserves integer world texels and visibility with independent camera zoom axes', () => {
    const { scene, camera, images } = sceneWithZoom(1);
    camera.zoomX = 2;
    const particles = createParticles({ phaser: { scene, scale: 8 } });
    particles.emit('forest-leaves', { at: [0, 0, 0] });
    particles.update(0);
    const first = images[0]!;
    expect(first.scale * camera.zoomX).toBe(2);
    expect(first.scale * camera.zoomY).toBe(1);

    camera.zoomX = 3;
    camera.zoomY = 2;
    particles.update(16);
    expect(first.visible).toBe(true);
    expect(first.scale * camera.zoomX).toBe(3);
    expect(first.scale * camera.zoomY).toBe(2);
    particles.dispose();

    const large = sceneWithZoom(1);
    large.camera.zoomX = 2;
    const largeParticles = createParticles({ phaser: { scene: large.scene, scale: 64 } });
    largeParticles.emit('forest-leaves', { at: [0, 0, 0] });
    largeParticles.update(0);
    expect(large.images[0]!.scale).toBe(3);
    largeParticles.dispose();
  });

  it('preserves integer world texels and visibility when more than one camera draws the scene', () => {
    const { scene, camera, cameras, images } = sceneWithZoom(1.5);
    cameras.push(sceneWithZoom(1).camera);
    const particles = createParticles({ phaser: { scene, scale: 8 } });
    particles.emit('forest-leaves', { at: [0, 0, 0] });
    particles.update(0);
    const first = images[0]!;
    expect(first.scale).toBe(1);

    camera.zoom = 3;
    particles.update(16);
    expect(first.visible).toBe(true);
    expect(first.scale).toBe(1);
    particles.dispose();
  });

  it('keeps screen-sized texels when all visible cameras use the same uniform zoom', () => {
    const { scene, cameras, images, layers } = sceneWithZoom(3);
    const other = sceneWithZoom(3).camera;
    other.id = 2;
    cameras.push(other);
    const particles = createParticles({ phaser: { scene, scale: 8 } });
    particles.emit('forest-leaves', { at: [0, 0, 0] });
    particles.update(0);
    const first = images[0]!;
    expect(first.scale * 3).toBeCloseTo(1);

    other.zoom = 1;
    other.visible = false;
    particles.update(16);
    expect(first.scale * 3).toBeCloseTo(1);

    other.visible = true;
    other.alpha = 0;
    particles.update(32);
    expect(first.scale * 3).toBeCloseTo(1);

    other.alpha = 1;
    layers[0]!.cameraFilter = other.id;
    particles.update(48);
    expect(first.scale * 3).toBeCloseTo(1);

    layers[0]!.cameraFilter = 0;
    other.zoomX = 3;
    other.zoomY = 1;
    particles.update(64);
    expect(first.scale).toBe(1);

    other.zoomX = 1;
    other.zoomY = 3;
    particles.update(80);
    expect(first.scale).toBe(1);
    particles.dispose();
  });
});
