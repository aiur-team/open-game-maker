import { z } from 'zod';

import {
  isoToWorld,
  LAYER_DEPTH,
  LAYERS,
  ROTATION,
  TILE_FACINGS,
  TILE_HEIGHT,
  TILE_WIDTH,
  type Layer,
  type TileFacing,
} from './grid.js';

const GID_MASK = 0x1fffffff;

const propertySchema = z.object({ name: z.string(), value: z.unknown() });
const tileLayerSchema = z.object({
  type: z.literal('tilelayer'),
  name: z.string(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  data: z.array(z.number().int().nonnegative()),
});
const objectSchema = z.object({
  id: z.number().int(),
  name: z.string().optional(),
  x: z.number(),
  y: z.number(),
  properties: z.array(propertySchema).optional(),
});
const objectLayerSchema = z.object({
  type: z.literal('objectgroup'),
  name: z.string(),
  objects: z.array(objectSchema),
});
const tiledMapSchema = z.object({
  orientation: z.string(),
  infinite: z.boolean().optional(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  tilewidth: z.number().int().positive(),
  tileheight: z.number().int().positive(),
  layers: z.array(z.discriminatedUnion('type', [tileLayerSchema, objectLayerSchema])),
  tilesets: z.array(
    z.object({
      firstgid: z.number().int().positive(),
      name: z.string(),
      tiles: z.array(
        z.object({
          id: z.number().int().nonnegative(),
          properties: z.array(propertySchema).optional(),
        }),
      ),
    }),
  ),
});

export type TiledIsoMap = z.input<typeof tiledMapSchema>;
type TiledMap = z.infer<typeof tiledMapSchema>;
type Tile = TiledMap['tilesets'][number]['tiles'][number];
type ObjectLayer = z.infer<typeof objectLayerSchema>;

export interface IsoPiece {
  key: string;
  layer: Layer;
  x: number;
  y: number;
  gid: number;
  asset: string;
  facing: TileFacing;
  depth: number;
  /** Height above the tile in 64-pixel grid units. */
  elevation?: number;
  /** Uniform scale about the asset's ground point. */
  scale?: number;
  /** Adjustment to the projected draw-order key, in screen pixels. */
  depthOffset?: number;
  solid: boolean;
  visible: boolean;
}

export interface IsoSpawn {
  id: number;
  name?: string;
  prefab?: string;
  x: number;
  y: number;
}

function property(properties: z.infer<typeof propertySchema>[] | undefined, name: string): unknown {
  return properties?.find((candidate) => candidate.name === name)?.value;
}

function facingOf(value: unknown, gid: number): TileFacing {
  const rotation = value ?? 0;
  if (typeof rotation !== 'number' || !Number.isInteger(rotation)) {
    throw new Error(`tile gid ${gid} rotation must be one of 0, 90, 180, 270`);
  }
  const normalized = ((rotation % 360) + 360) % 360;
  const facing = TILE_FACINGS.find((side) => ROTATION[side] === normalized);
  if (!facing) throw new Error(`tile gid ${gid} rotation must be one of 0, 90, 180, 270`);
  return facing;
}

/** Projected footprint sort key; layer bias is deterministic for pieces sharing a cell. */
export function depthOf(x: number, y: number, layer: Layer): number {
  return isoToWorld(x, y).y + LAYER_DEPTH[layer];
}

function tilesByGid(map: TiledMap): Map<number, Tile> {
  const tileByGid = new Map<number, Tile>();
  for (const tileset of map.tilesets) {
    for (const tile of tileset.tiles) {
      const gid = tileset.firstgid + tile.id;
      if (tileByGid.has(gid)) throw new Error(`tile gid ${gid} appears in more than one tileset`);
      tileByGid.set(gid, tile);
    }
  }
  return tileByGid;
}

function spawnsOf(layer: ObjectLayer): IsoSpawn[] {
  if (layer.name !== 'spawns') throw new Error(`object layer "${layer.name}" is not the spawns layer`);
  return layer.objects.map((object) => {
    const prefab = property(object.properties, 'prefab');
    if (prefab !== undefined && typeof prefab !== 'string') {
      throw new Error(`spawn ${object.id} prefab must be a string`);
    }
    return {
      id: object.id,
      ...(object.name ? { name: object.name } : {}),
      ...(typeof prefab === 'string' ? { prefab } : {}),
      x: object.x,
      y: object.y,
    };
  });
}

/** What a tile's properties say about each piece drawn with it; everything but the cell. */
function pieceFacts({ properties }: Tile, gid: number, layer: Layer) {
  const asset = property(properties, 'asset');
  if (typeof asset !== 'string' || asset.length === 0) {
    throw new Error(`tile gid ${gid} asset must be a non-empty lock id`);
  }
  const explicitSolid = property(properties, 'solid');
  if (explicitSolid !== undefined && typeof explicitSolid !== 'boolean') {
    throw new Error(`tile gid ${gid} solid must be a boolean`);
  }
  const elevation = property(properties, 'elevation');
  const scale = property(properties, 'scale');
  const depthOffset = property(properties, 'depthOffset');
  if (
    depthOffset !== undefined &&
    (typeof depthOffset !== 'number' || !Number.isFinite(depthOffset) || (layer === 'floor' && depthOffset !== 0))
  )
    throw new Error(`tile gid ${gid} depthOffset must be finite and 0 on floor`);
  const validScale = typeof scale === 'number' && Number.isFinite(scale) && scale > 0;
  if (elevation !== undefined && (typeof elevation !== 'number' || !Number.isFinite(elevation) || elevation < 0)) {
    throw new Error(`tile gid ${gid} elevation must be a non-negative finite number`);
  }
  if (layer === 'floor' && elevation !== undefined && elevation !== 0) {
    throw new Error('floor tiles cannot have elevation');
  }
  return {
    asset,
    facing: facingOf(property(properties, 'rotation'), gid),
    solid: explicitSolid ?? layer === 'wall',
    placed: {
      ...(typeof elevation === 'number' ? { elevation } : {}),
      ...(validScale && (layer !== 'floor' || scale === 1) ? { scale } : {}),
      ...(typeof depthOffset === 'number' ? { depthOffset } : {}),
    } satisfies Pick<IsoPiece, 'elevation' | 'scale' | 'depthOffset'>,
  };
}

function piecesOf(layer: z.infer<typeof tileLayerSchema>, map: TiledMap, tileByGid: Map<number, Tile>): IsoPiece[] {
  const extraLayer = /^(wall|decor|roof)#[1-9]\d*$/.exec(layer.name);
  if (!(LAYERS as readonly string[]).includes(layer.name) && !extraLayer) {
    throw new Error(`tile layer "${layer.name}" is not one of ${LAYERS.join(', ')} or a numbered sprite layer`);
  }
  if (layer.width !== map.width || layer.height !== map.height || layer.data.length !== map.width * map.height) {
    throw new Error(`tile layer "${layer.name}" does not cover the ${map.width}x${map.height} map`);
  }
  const name = (extraLayer?.[1] ?? layer.name) as Layer;
  const pieces: IsoPiece[] = [];
  layer.data.forEach((gid, index) => {
    if (gid === 0) return;
    if (gid > GID_MASK) throw new Error(`tile layer "${name}" uses unsupported Tiled transform flags`);
    const tile = tileByGid.get(gid);
    if (!tile) throw new Error(`tile gid ${gid} has no asset binding in this map`);
    const { asset, facing, solid, placed } = pieceFacts(tile, gid, name);
    const x = index % map.width;
    const y = Math.floor(index / map.width);
    pieces.push({
      key: `${layer.name}:${x},${y}`,
      layer: name,
      x,
      y,
      gid,
      asset,
      facing,
      depth: depthOf(x, y, name) + (placed.depthOffset ?? 0),
      ...placed,
      solid,
      visible: true,
    });
  });
  return pieces;
}

/** Reads the finite Tiled subset; refuses anything it cannot draw. */
export function readTiledMap(json: unknown): {
  width: number;
  height: number;
  pieces: IsoPiece[];
  spawns: IsoSpawn[];
} {
  const map = tiledMapSchema.parse(json);
  if (map.orientation !== 'isometric') throw new Error('map orientation must be isometric');
  if (map.infinite === true) throw new Error('map must be finite');
  if (map.tilewidth !== TILE_WIDTH || map.tileheight !== TILE_HEIGHT) {
    throw new Error(`map tiles are ${map.tilewidth}x${map.tileheight}; isometric maps must be 128x64`);
  }
  const tileByGid = tilesByGid(map);
  const pieces: IsoPiece[] = [];
  const spawns: IsoSpawn[] = [];
  const seenLayers = new Set<string>();
  for (const layer of map.layers) {
    if (seenLayers.has(layer.name)) throw new Error(`layer "${layer.name}" appears twice`);
    seenLayers.add(layer.name);
    /* No spread into push: a large map has more pieces than a call takes arguments. */
    if (layer.type === 'objectgroup') for (const spawn of spawnsOf(layer)) spawns.push(spawn);
    else for (const piece of piecesOf(layer, map, tileByGid)) pieces.push(piece);
  }
  for (const required of [...LAYERS, 'spawns']) {
    if (!seenLayers.has(required)) throw new Error(`map is missing required layer "${required}"`);
  }
  return { width: map.width, height: map.height, pieces, spawns };
}
