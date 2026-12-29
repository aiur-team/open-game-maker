import {
  SceneDocSchema,
  type SceneDoc,
  type SceneLayer,
  type SceneObject,
  type SceneTile,
} from '@ogm/contracts/browser';

import { ROTATION, TILE_HEIGHT, TILE_WIDTH, type TileFacing } from './grid.js';
import { IsoMap } from './map.js';
import type { TiledIsoMap } from './tiled.js';

/** The object layer that holds Tiled spawn points, and the `asset` its objects carry. */
export const SPAWNS_LAYER = 'spawns';
export const SPAWN_ASSET = 'spawn';

/** Every layer is a dense `width * height` array; far past any scene a phone can draw, and well inside array limits. */
const MAX_CELLS = 512 * 512;
const SCENE_TAGS = ['gate', 'exit', 'ruin', 'formal'] as const;

type SpawnJson = { id: number; name?: string; x: number; y: number; properties?: { name: string; value: unknown }[] };

/** Tiled names numbered sprite layers `wall#1`; scene ids cannot hold `#`. */
const sceneLayerId = (name: string): string => name.replace('#', '-');
const tiledLayerName = (id: string): string => id.replace(/^(wall|decor|roof)-([1-9]\d*)$/, '$1#$2');
const defaultSolid = (layer: string): boolean => layer === 'wall';

/**
 * Isometric Tiled map to a scene document for the pack `ids.packAdapter` names. Every piece becomes a tile keyed by cell on its layer, with an
 * explicit facing, and `props.solid` only where it differs from the layer default (walls block, the rest do not).
 * Spawns become objects on the `spawns` layer; a pose is the Tiled object position in tile-height (64 px) units.
 */
export function isoMapToScene(json: TiledIsoMap, ids: { game: string; scene: string; packAdapter: string }): SceneDoc {
  const map = new IsoMap(json);
  const tagsByGid = new Map<number, string>();
  const rolesByGid = new Map<number, string>();
  const scalesByGid = new Map<number, unknown>();
  for (const set of json.tilesets)
    for (const tile of set.tiles) {
      const value = tile.properties?.find((property) => property.name === 'tags')?.value;
      const role = tile.properties?.find((property) => property.name === 'role')?.value;
      const scale = tile.properties?.find((property) => property.name === 'scale')?.value;
      if (scale !== undefined) scalesByGid.set(set.firstgid + tile.id, scale);
      if (typeof role === 'string') rolesByGid.set(set.firstgid + tile.id, role);
      const tags = typeof value === 'string' ? value : undefined;
      const flags = SCENE_TAGS.filter(
        (name) => tile.properties?.find((property) => property.name === name)?.value === true,
      );
      if (tags !== undefined || flags.length)
        tagsByGid.set(set.firstgid + tile.id, [tags, ...flags].filter(Boolean).join(','));
    }
  const layers: Record<string, SceneLayer> = {};
  json.layers.forEach((layer, order) => {
    layers[sceneLayerId(layer.name)] =
      layer.type === 'objectgroup' ? { kind: 'objects', order } : { kind: 'tiles', order, tiles: {} };
  });
  for (const piece of map.pieces()) {
    if (scalesByGid.has(piece.gid) && piece.scale === undefined)
      throw new Error(`tile gid ${piece.gid} has an unsupported scale and cannot become a scene`);
    const layerName = piece.key.slice(0, piece.key.indexOf(':'));
    const tags = tagsByGid.get(piece.gid);
    const props = {
      ...(piece.solid === defaultSolid(piece.layer) ? {} : { solid: piece.solid }),
      ...(tags === undefined ? {} : { tags }),
      ...(piece.scale === undefined ? {} : { scale: piece.scale }),
      ...(piece.depthOffset === undefined ? {} : { depthOffset: piece.depthOffset }),
      ...(rolesByGid.has(piece.gid) ? { role: rolesByGid.get(piece.gid)! } : {}),
    };
    const tile: SceneTile = {
      asset: piece.asset,
      facing: piece.facing,
      ...(piece.elevation === undefined ? {} : { elevation: piece.elevation }),
      ...(Object.keys(props).length ? { props } : {}),
    };
    layers[sceneLayerId(layerName)]!.tiles![`${piece.x},${piece.y}`] = tile;
  }
  const objects: Record<string, SceneObject> = {};
  for (const spawn of map.spawns) {
    if (objects[`spawn-${spawn.id}`]) throw new Error(`map has two spawns with id ${spawn.id}`);
    const props = {
      ...(spawn.name === undefined ? {} : { name: spawn.name }),
      ...(spawn.prefab === undefined ? {} : { prefab: spawn.prefab }),
    };
    objects[`spawn-${spawn.id}`] = {
      asset: SPAWN_ASSET,
      layer: SPAWNS_LAYER,
      pose: { x: spawn.x / TILE_HEIGHT, y: spawn.y / TILE_HEIGHT },
      ...(Object.keys(props).length > 0 ? { props } : {}),
    };
  }
  return SceneDocSchema.parse({
    schemaVersion: 1,
    game: ids.game,
    scene: ids.scene,
    packAdapter: ids.packAdapter,
    bounds: { width: map.width, height: map.height },
    layers,
    objects,
    hd2d: {},
  });
}

function refuse(message: string): never {
  throw new Error(`scene cannot become an isometric map: ${message}`);
}

function spawnOf(id: string, object: SceneObject): SpawnJson {
  const tiledId = /^spawn-(-?\d+)$/.exec(id)?.[1];
  if (tiledId === undefined) refuse(`spawn object "${id}" must be named spawn-<number>`);
  if (object.asset !== SPAWN_ASSET) refuse(`object "${id}" on the spawns layer must have asset "${SPAWN_ASSET}"`);
  const extra = (['rotation', 'facing', 'flip'] as const).filter((field) => object[field] !== undefined);
  if (object.pose.elevation !== undefined) refuse(`spawn "${id}" has an elevation, which a Tiled spawn cannot hold`);
  if (extra.length > 0) refuse(`spawn "${id}" has ${extra.join(', ')}, which a Tiled spawn cannot hold`);
  const { name, prefab, ...rest } = object.props ?? {};
  if (Object.keys(rest).length > 0) refuse(`spawn "${id}" has props ${Object.keys(rest).join(', ')}`);
  if (name !== undefined && typeof name !== 'string') refuse(`spawn "${id}" name must be a string`);
  return {
    id: Number(tiledId),
    ...(name === undefined ? {} : { name }),
    x: object.pose.x * TILE_HEIGHT,
    y: object.pose.y * TILE_HEIGHT,
    ...(prefab === undefined ? {} : { properties: [{ name: 'prefab', value: prefab }] }),
  };
}

/**
 * Scene document to the Tiled subset `IsoMap` reads; `new IsoMap(sceneToIsoMap(doc, pack))` is how a game loads a scene.
 * Refuses a scene of another pack and anything the map cannot draw (flips, hidden layers, objects outside the spawns layer, unknown tile props)
 * rather than dropping it. HD-2D settings and creator locks are not map data and stay in the document: the game reads
 * `doc.hd2d` itself, and a document rebuilt from a map has no locks, so never push one over an existing scene.
 */
export function sceneToIsoMap(input: SceneDoc, packAdapter: string): TiledIsoMap {
  const doc = SceneDocSchema.parse(input);
  if (doc.packAdapter !== packAdapter) refuse(`its pack adapter is ${doc.packAdapter}`);
  if (!doc.bounds) refuse('it has no bounds');
  const { width, height } = doc.bounds;
  if (width * height > MAX_CELLS) refuse(`${width}x${height} is more than ${MAX_CELLS} cells`);
  const gids = new Map<string, number>();
  const tiles: TiledIsoMap['tilesets'][number]['tiles'] = [];
  const ordered = Object.entries(doc.layers).sort(([, a], [, b]) => a.order - b.order);
  const layers: TiledIsoMap['layers'] = ordered.map(([id, layer]) => {
    if (layer.visible === false) refuse(`layer "${id}" is hidden; the game draws every layer`);
    if (layer.kind === 'objects') {
      if (id !== SPAWNS_LAYER) refuse(`objects layer "${id}"; isometric pieces are tiles`);
      const objects = Object.entries(doc.objects)
        .filter(([, object]) => object.layer === id)
        .map(([objectId, object]) => spawnOf(objectId, object))
        .sort((a, b) => a.id - b.id);
      return { type: 'objectgroup', name: id, objects };
    }
    const data = Array<number>(width * height).fill(0);
    for (const [cell, tile] of Object.entries(layer.tiles ?? {})) {
      const [x, y] = cell.split(',').map(Number) as [number, number];
      if (x < 0 || y < 0 || x >= width || y >= height) refuse(`tile ${id}:${cell} is outside ${width}x${height}`);
      if (tile.flip) refuse(`tile ${id}:${cell} is flipped; the pack draws facings instead`);
      const facing = (tile.facing ?? 'E') as TileFacing;
      if (!Object.hasOwn(ROTATION, facing)) refuse(`tile ${id}:${cell} facing ${tile.facing} is not E, N, W or S`);
      const {
        solid = defaultSolid(id.replace(/-\d+$/, '')),
        tags,
        scale,
        role,
        depthOffset,
        ...rest
      } = tile.props ?? {};
      if (typeof solid !== 'boolean') refuse(`tile ${id}:${cell} solid must be a boolean`);
      if (tags !== undefined && typeof tags !== 'string') refuse(`tile ${id}:${cell} tags must be a string`);
      if (role !== undefined && typeof role !== 'string') refuse(`tile ${id}:${cell} role must be a string`);
      if (
        depthOffset !== undefined &&
        (typeof depthOffset !== 'number' || !Number.isFinite(depthOffset) || (id === 'floor' && depthOffset !== 0))
      )
        refuse(`tile ${id}:${cell} depthOffset must be finite and 0 on floor`);
      if (
        scale !== undefined &&
        (typeof scale !== 'number' || !Number.isFinite(scale) || scale <= 0 || (id === 'floor' && scale !== 1))
      )
        refuse(`tile ${id}:${cell} scale must be positive; floor scale must be 1`);
      if (Object.keys(rest).length > 0) refuse(`tile ${id}:${cell} has props ${Object.keys(rest).join(', ')}`);
      const signature = JSON.stringify([
        tile.asset,
        facing,
        solid,
        tile.elevation ?? null,
        tags,
        scale,
        role,
        depthOffset,
      ]);
      let gid = gids.get(signature);
      if (gid === undefined) {
        gid = tiles.length + 1;
        gids.set(signature, gid);
        tiles.push({
          id: gid - 1,
          properties: [
            { name: 'asset', value: tile.asset },
            { name: 'rotation', value: ROTATION[facing] },
            { name: 'solid', value: solid },
            ...(tags === undefined ? [] : [{ name: 'tags', value: tags }]),
            ...(scale === undefined ? [] : [{ name: 'scale', value: scale }]),
            ...(depthOffset === undefined ? [] : [{ name: 'depthOffset', value: depthOffset }]),
            ...(role === undefined ? [] : [{ name: 'role', value: role }]),
            ...(tile.elevation === undefined ? [] : [{ name: 'elevation', value: tile.elevation }]),
          ],
        });
      }
      data[y * width + x] = gid;
    }
    return { type: 'tilelayer', name: tiledLayerName(id), width, height, data };
  });
  return {
    orientation: 'isometric',
    infinite: false,
    width,
    height,
    tilewidth: TILE_WIDTH,
    tileheight: TILE_HEIGHT,
    layers,
    tilesets: [{ firstgid: 1, name: 'scene', tiles }],
  };
}
