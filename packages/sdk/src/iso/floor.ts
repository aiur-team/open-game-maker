import type Phaser from 'phaser';

import { IMAGE_ANCHOR_Y, TILE_HEIGHT, TILE_WIDTH } from './grid.js';
import type { IsoPiece } from './tiled.js';

let floorTextureSerial = 0;

/** Binds the floor pieces of a map to a Phaser isometric Tilemap layer; their textures are already loaded. */
export function renderFloor(
  scene: Phaser.Scene,
  width: number,
  height: number,
  floorPieces: readonly IsoPiece[],
): Phaser.Tilemaps.TilemapLayer {
  // Phaser caches coordinate-conversion functions in its Tilemap constructor.
  // Seed a minimal Tiled map so isometric conversion and culling agree with the layer.
  const serial = floorTextureSerial++;
  const mapKey = `iso-map:${serial}`;
  scene.cache.tilemap.add(mapKey, {
    format: 1, // Phaser.Tilemaps.Formats.TILED_JSON
    data: {
      orientation: 'isometric',
      width,
      height,
      tilewidth: TILE_WIDTH,
      tileheight: TILE_HEIGHT,
      layers: [],
      tilesets: [],
    },
  });
  let tilemap: Phaser.Tilemaps.Tilemap;
  try {
    tilemap = scene.make.tilemap({ key: mapKey });
  } finally {
    scene.cache.tilemap.remove(mapKey);
  }
  // The map has no predeclared Tiled tilesets; allow addTilesetImage to bind
  // the runtime textures while retaining the constructor's isometric converters.
  tilemap.format = 2; // Phaser.Tilemaps.Formats.ARRAY_2D
  const byGid = new Map<number, IsoPiece>();
  for (const piece of floorPieces) if (!byGid.has(piece.gid)) byGid.set(piece.gid, piece);
  const sources = [...byGid.values()].map((piece) => ({
    piece,
    texture: scene.textures.get(`${piece.asset}:${piece.facing}`),
  }));
  const imageWidth = sources.reduce((width, source) => Math.max(width, source.texture.getSourceImage().width), 0);
  const imageHeight = sources.reduce((height, source) => Math.max(height, source.texture.getSourceImage().height), 0);
  const textureKeys: string[] = [];
  const tilesets = sources.map(({ piece, texture }) => {
    const image = texture.getSourceImage();
    // Phaser handles tile offsets differently in Canvas and WebGL, and its WebGL
    // offsets do not scale with the layer. Center each source on a common canvas.
    const key = `iso-floor:${serial}:${piece.gid}`;
    const normalized = scene.textures.createCanvas(key, imageWidth, imageHeight);
    if (!normalized) throw new Error(`could not create texture for tile gid ${piece.gid}`);
    textureKeys.push(key);
    normalized.getContext().drawImage(image as CanvasImageSource, (imageWidth - image.width) / 2, 0);
    normalized.refresh();
    normalized.setFilter(texture.source[0]!.scaleMode);
    const tileset = tilemap.addTilesetImage(`gid-${piece.gid}`, key, imageWidth, imageHeight, 0, 0, piece.gid);
    if (!tileset) throw new Error(`texture for tile gid ${piece.gid} is not loaded`);
    return tileset;
  });
  const floor = tilemap.createBlankLayer('floor', tilesets) ?? undefined;
  if (!floor) throw new Error('could not create isometric floor layer');
  const rows = Array.from({ length: height }, () => Array<number>(width).fill(-1));
  for (const piece of floorPieces) if (piece.visible) rows[piece.y]![piece.x] = piece.gid;
  floor.putTilesAt(rows, 0, 0);
  floor.setPosition(height * (TILE_WIDTH / 2) - imageWidth / 2, TILE_HEIGHT - IMAGE_ANCHOR_Y).setDepth(-1);
  // The layer origin is the image's top-left; include the full image in camera culling.
  floor.setCullPadding(Math.ceil(imageWidth / TILE_WIDTH) + 1, Math.ceil(imageHeight / TILE_HEIGHT) + 1);
  floor.once('destroy', () => {
    for (const key of textureKeys) scene.textures.remove(key);
  });
  return floor;
}
