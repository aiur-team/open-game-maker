import Phaser from 'phaser';

import type { Runtime } from '../../core/runtime.js';
import { createPhaserGame } from '../../phaser/game.js';
import { bindLookSprite } from '../phaser.js';
import type { Figures } from './game.js';

const GREEN = '#68a040';
const SIZE = 40;

/** Two frames of a green figure: opaque, and half see-through as the soft edge of a drawn figure is. */
function sheet(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = SIZE * 2;
  canvas.height = SIZE;
  const context = canvas.getContext('2d')!;
  context.fillStyle = GREEN;
  context.fillRect(0, 0, SIZE, SIZE);
  context.globalAlpha = 0.5;
  context.fillRect(SIZE, 0, SIZE, SIZE);
  return canvas;
}

export async function startPhaser(runtime: Runtime<unknown, unknown>, parent: HTMLElement): Promise<Figures> {
  const sprites = new Map<string, Phaser.GameObjects.Sprite>();
  let scene!: Phaser.Scene;
  const place = (name: string, frame = 0) => {
    const sprite = scene.add.sprite(40 + sprites.size * 80, 80, 'figure', frame).setOrigin(0.25, 0.5);
    sprites.set(name, sprite);
    return sprite;
  };
  class Level extends Phaser.Scene {
    create() {
      scene = this.scene.scene;
      this.cameras.main.setBackgroundColor('#000000');
      this.textures.addSpriteSheet('figure', sheet() as unknown as HTMLImageElement, {
        frameWidth: SIZE,
        frameHeight: SIZE,
      });
      this.anims.create({ key: 'walk', frames: [{ key: 'figure', frame: 0 }], frameRate: 60, repeat: -1 });
      bindLookSprite(place('scout'), { asset: 't3:looks/scout' });
      bindLookSprite(place('hero'), { kind: 'hero' });
      bindLookSprite(place('walking').play('walk'), { group: 'enemy' });
      bindLookSprite(place('edge', 1), { group: 'enemy' });
      bindLookSprite(place('struck'), { group: 'enemy' });
      /* A pack helper binds by asset, then the game says more. */
      const twice = place('twice');
      bindLookSprite(twice, { asset: 't3:looks/scout' });
      bindLookSprite(twice, { group: 'enemy' });
    }
  }
  const { game } = await createPhaserGame(runtime, {
    parent,
    presentation: { orientation: 'any', minLogical: { w: 640, h: 160 }, fit: 'fixed' },
    scenes: [Level],
    renderer: 'webgl',
  });
  await new Promise<void>((resolve) => {
    const wait = () => (sprites.size > 0 ? resolve() : requestAnimationFrame(wait));
    wait();
  });
  return {
    pixel: (figure) =>
      new Promise((resolve) => {
        const { x, y } = sprites.get(figure)!;
        game.renderer.snapshotPixel(x, y, (colour) => {
          const { red, green, blue } = colour as Phaser.Display.Color;
          resolve([red, green, blue]);
        });
      }),
    spawn: () => void bindLookSprite(place('late'), { kind: 'scout' }),
    flash: (on) => {
      const struck = sprites.get('struck')!;
      if (on) struck.setTint(0xffffff).setTintMode(Phaser.TintModes.FILL);
      else struck.clearTint();
    },
    drop: () => {
      scene.textures.remove('figure');
      for (const sprite of sprites.values()) sprite.destroy();
      return scene.textures.getTextureKeys().filter((key) => key.includes('|look:')).length;
    },
    extra: () => ({
      copies: scene.textures.getTextureKeys().filter((key) => key.includes('|look:')).length,
      origin: sprites.get('scout')!.originX,
      texture: sprites.get('scout')!.texture.key,
    }),
  };
}
