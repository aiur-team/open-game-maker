/**
 * Isometric grid maps: 128x64 ground diamonds with taller pieces drawn in four facings. Grid maths, the Tiled subset,
 * terrain, assembly of runs and buildings, and scene documents. No pack is named here; Phaser is only a type.
 */
export {
  CATEGORY_LAYERS,
  IMAGE_ANCHOR_Y,
  isoToWorld,
  layerForCategory,
  worldToIso,
  type IsoPoint,
  type Layer,
  type TileFacing,
} from './grid.js';
export { type IsoPiece, type IsoSpawn, type TiledIsoMap } from './tiled.js';
export { IsoMap, type IsoPieceState, type RenderedIsoMap, type RenderedIsoSprite } from './map.js';
export {
  CASES,
  CORNER,
  FULL_CASE,
  QUARTERS,
  TerrainMap,
  VARIANTS,
  renderTerrain,
  terrainHash,
  terrainSheet,
  type CellRect,
  type Quarter,
  type RenderedTerrain,
  type TerrainDecal,
  type TerrainMapOptions,
  type TerrainPiece,
  type TerrainSpec,
} from './terrain.js';
export {
  paletteFrom,
  validatePlacement,
  type PaletteCategory,
  type PalettePrefab,
  type PlacementKind,
} from './palette.js';
export { assemblyMap, type AssemblyPlacement } from './assembly-map.js';
export { naturalScatter, variedSteppingStonePath, type DressingStyle, type SteppingStyle } from './assembly-ground.js';
export { gridPath } from './placement.js';
export { boundary, type BoundaryEdge, type CellEdge } from './boundary.js';
export { verticesForOpenings } from './openings.js';
export { polylineEdges, type EdgePolyline } from './polyline-edges.js';
export { buildingLayout } from './building-layout.js';
export { isoMapToScene, sceneToIsoMap, SPAWN_ASSET, SPAWNS_LAYER } from './scene-convert.js';
export { isoSceneAdapter, SCENE_LAYERS, type IsoSceneAdapter } from './scene-adapter.js';
export { cellAt, cellCenter, gridAt, sceneDrawList, sceneExtent, type SceneDrawPiece } from './scene-draw.js';
