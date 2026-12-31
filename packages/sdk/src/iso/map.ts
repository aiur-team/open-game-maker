import type Phaser from 'phaser';

import type { AssetLoader } from '../assets/index.js';
import { renderFloor } from './floor.js';
import { IMAGE_ANCHOR_Y, isoToWorld, TILE_HEIGHT, TILE_WIDTH, type Layer } from './grid.js';
import { depthOf, readTiledMap, type IsoPiece, type IsoSpawn } from './tiled.js';

export interface IsoPieceState {
  solid?: boolean;
  visible?: boolean;
}

export interface RenderedIsoSprite {
  key: string;
  object: Phaser.GameObjects.Image;
}

export interface RenderedIsoMap {
  floor?: Phaser.Tilemaps.TilemapLayer;
  sprites: RenderedIsoSprite[];
}

function basename(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

/** Waits for this map's queued images only; another file failing in the same loader batch is unrelated. */
function loadImages(scene: Phaser.Scene, keys: ReadonlySet<string>): Promise<void> {
  if (keys.size === 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const failed: string[] = [];
    const onError = (file: { key: string; src?: string }) => {
      if (keys.has(file.key)) failed.push(`${file.key} (${file.src ?? 'no url'})`);
    };
    scene.load.on('loaderror', onError);
    scene.load.once('complete', () => {
      scene.load.off('loaderror', onError);
      if (failed.length > 0) reject(new Error(`Failed to load isometric pieces: ${failed.join(', ')}`));
      else resolve();
    });
    scene.load.start();
  });
}

/** Parsed, engine-neutral state for the finite Tiled subset {@link readTiledMap} accepts. */
export class IsoMap {
  readonly width: number;
  readonly height: number;
  readonly spawns: readonly IsoSpawn[];
  readonly #basePieces: readonly IsoPiece[];
  readonly #baseByKey = new Map<string, IsoPiece>();
  readonly #state = new Map<string, Required<IsoPieceState>>();
  readonly #rendered = new Map<string, Phaser.GameObjects.Image>();
  #floor?: Phaser.Tilemaps.TilemapLayer;

  constructor(json: unknown) {
    const { width, height, pieces, spawns } = readTiledMap(json);
    this.width = width;
    this.height = height;
    this.#basePieces = pieces;
    this.spawns = spawns;
    for (const piece of pieces) {
      this.#baseByKey.set(piece.key, piece);
      this.#state.set(piece.key, { solid: piece.solid, visible: piece.visible });
    }
  }

  /** Current pieces in stable Tiled order. */
  pieces(layer?: Layer): IsoPiece[] {
    return this.#basePieces
      .filter((piece) => layer === undefined || piece.layer === layer)
      .map((piece) => ({ ...piece, ...this.#state.get(piece.key)! }));
  }

  hasFloor(x: number, y: number): boolean {
    return this.#basePieces.some(
      (piece) => piece.layer === 'floor' && piece.x === x && piece.y === y && this.#state.get(piece.key)!.visible,
    );
  }

  /** Projected footprint sort key; layer bias is deterministic for pieces sharing a cell. */
  depthOf(x: number, y: number, layer: Layer): number {
    return depthOf(x, y, layer);
  }

  /** Applies game-owned door/destructible state without assigning gameplay meaning to an asset. */
  sync(overrides: Readonly<Record<string, IsoPieceState>>): void {
    for (const [key, override] of Object.entries(overrides)) {
      const current = this.#state.get(key);
      if (!current) throw new Error(`unknown isometric piece ${key}`);
      const next = {
        solid: override.solid ?? current.solid,
        visible: override.visible ?? current.visible,
      };
      if (next.solid === current.solid && next.visible === current.visible) continue;
      this.#state.set(key, next);
      if (next.visible !== current.visible) {
        const piece = this.#baseByKey.get(key)!;
        if (piece.layer === 'floor' && this.#floor) {
          if (next.visible) this.#floor.putTileAt(piece.gid, piece.x, piece.y);
          else this.#floor.removeTileAt(piece.x, piece.y);
        } else {
          this.#rendered.get(key)?.setVisible(next.visible);
        }
      }
    }
  }

  /** `[y][x]` is true for a currently visible, solid wall piece. */
  collisionGrid(): boolean[][] {
    const grid = Array.from({ length: this.height }, () => Array<boolean>(this.width).fill(false));
    for (const piece of this.#basePieces) {
      const state = this.#state.get(piece.key)!;
      if (piece.layer === 'wall' && state.visible && state.solid) grid[piece.y]![piece.x] = true;
    }
    return grid;
  }

  /** Visible roof pieces occupying a tile, for a game-owned cutaway policy. */
  roofTilesAbove(x: number, y: number): IsoPiece[] {
    return this.#basePieces
      .filter(
        (piece) => piece.layer === 'roof' && piece.x === x && piece.y === y && this.#state.get(piece.key)!.visible,
      )
      .map((piece) => ({ ...piece, ...this.#state.get(piece.key)! }));
  }

  /** Binds the floor to a Phaser isometric Tilemap and every taller layer to depth-sorted facing images. */
  async render(scene: Phaser.Scene, loader: AssetLoader): Promise<RenderedIsoMap> {
    this.#floor = undefined;
    this.#rendered.clear();
    const texturePieces = this.pieces();
    const queued = new Set<string>();
    for (const piece of texturePieces) {
      const texture = `${piece.asset}:${piece.facing}`;
      if (scene.textures.exists(texture) || queued.has(texture)) continue;
      const resolved = loader.resolve(piece.asset);
      const facingPath = resolved.meta?.sprite?.facings?.[piece.facing];
      if (!facingPath) throw new Error(`Asset ${piece.asset} has no ${piece.facing} isometric facing`);
      scene.load.image(texture, new URL(basename(facingPath), resolved.url).toString());
      queued.add(texture);
    }
    await loadImages(scene, queued);

    const all = this.pieces();
    const floorPieces = all.filter((piece) => piece.layer === 'floor');
    let floor: Phaser.Tilemaps.TilemapLayer | undefined;
    if (floorPieces.length > 0) {
      floor = renderFloor(scene, this.width, this.height, floorPieces);
      this.#floor = floor;
    }

    const sprites = all
      .filter((piece) => piece.layer !== 'floor')
      .sort((a, b) => a.depth - b.depth || a.x - b.x)
      .map((piece) => {
        const point = isoToWorld(piece.x, piece.y);
        const object = scene.add
          .image(
            this.height * (TILE_WIDTH / 2) + point.x,
            TILE_HEIGHT + point.y - (piece.elevation ?? 0) * TILE_HEIGHT,
            `${piece.asset}:${piece.facing}`,
          )
          .setOrigin(0.5, IMAGE_ANCHOR_Y / scene.textures.get(`${piece.asset}:${piece.facing}`).getSourceImage().height)
          .setDepth(piece.depth)
          .setVisible(piece.visible);
        if (piece.scale !== undefined) object.setScale(piece.scale);
        this.#rendered.set(piece.key, object);
        return { key: piece.key, object };
      });
    return { ...(floor ? { floor } : {}), sprites };
  }
}
