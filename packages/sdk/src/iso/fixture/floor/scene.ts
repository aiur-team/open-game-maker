import Phaser from 'phaser';

import type { AssetLoader } from '../../../assets/index.js';
import { IsoMap, isoToWorld } from '../../index.js';
import { fixtureMap4x4 } from '../../map-4x4.fixture.js';

const imageWidth = (window as unknown as { imageWidth: number }).imageWidth;
class FloorScene extends Phaser.Scene {
  async create() {
    const texture = document.createElement('canvas');
    texture.width = imageWidth;
    texture.height = 256;
    const context = texture.getContext('2d')!;
    const imageSource = (window as unknown as { imageSource?: string }).imageSource;
    if (imageSource) {
      const image = new Image();
      image.src = imageSource;
      await image.decode();
      context.drawImage(image, 0, 0);
    } else {
      context.fillStyle = '#60c060';
      for (let y = 176; y <= 240; y++) {
        const half = 2 * (32 - Math.abs(y - 208));
        context.fillRect(Math.max(0, imageWidth / 2 - half), y, Math.min(imageWidth, 2 * half + 1), 1);
      }
    }
    this.textures.addCanvas('ground-01:E', texture);
    const mixed = (window as unknown as { mixed?: boolean }).mixed;
    if (mixed) {
      const wide = document.createElement('canvas');
      wide.width = 256;
      wide.height = 256;
      wide.getContext('2d')!.drawImage(texture, 64, 0);
      this.textures.addCanvas('ground-wide:E', wide);
    }
    const source = fixtureMap4x4();
    if (mixed)
      source.tilesets[0]!.tiles.push({
        id: 8,
        properties: [
          { name: 'asset', value: 'ground-wide' },
          { name: 'rotation', value: 0 },
        ],
      });
    const map = {
      ...source,
      width: 3,
      height: 3,
      layers: source.layers.map((layer) =>
        layer.type === 'tilelayer'
          ? {
              ...layer,
              width: 3,
              height: 3,
              data: Array.from({ length: 9 }, (_, i) => (layer.name === 'floor' ? (mixed && i % 2 ? 9 : 1) : 0)),
            }
          : layer,
      ),
    };
    const actorImage = document.createElement('canvas');
    actorImage.width = 64;
    actorImage.height = 64;
    const actorContext = actorImage.getContext('2d')!;
    actorContext.fillStyle = '#ffe000';
    actorContext.fillRect(27, 8, 10, 24);
    this.textures.addCanvas('actor', actorImage);
    const rendered = await new IsoMap(map).render(this, {} as AssetLoader);
    (window as unknown as { floor: Phaser.Tilemaps.TilemapLayer | undefined }).floor = rendered.floor;
    const point = isoToWorld(1, 1);
    const feet = 64 + point.y;
    this.add.image(3 * 64 + point.x, feet, 'actor').setDepth(feet);
    this.game.events.once(Phaser.Core.Events.POST_RENDER, () => {
      (window as unknown as { floorReady: boolean }).floorReady = true;
    });
  }
}
new Phaser.Game({
  type: (window as unknown as { useCanvas?: boolean }).useCanvas ? Phaser.CANVAS : Phaser.WEBGL,
  width: 400,
  height: 280,
  backgroundColor: '#111827',
  render: { preserveDrawingBuffer: true },
  scene: FloorScene,
});
