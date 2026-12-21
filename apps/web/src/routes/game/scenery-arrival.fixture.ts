/* A scene before its scenery has been placed, and after one tree has arrived. */
const scene = {
  version: 1,
  items: [],
  terrain: [],
  lighting: 'warm-forest',
  camera: { position: [8, 8, 8], target: [0, 0, 0], zoom: 1 },
};
const tree = {
  id: 'tree',
  assetId: 't3:fixture/tree',
  position: [0, 0, 0],
  rotation: [0, 0, 0],
  scale: [1, 1, 1],
  layer: 'mid',
};
export const emptyScenery = { scene, assets: [] };
export const plantedScenery = { scene: { ...scene, items: [tree] }, assets: [] };
/* A no-build game with nothing in its scene shows coming soon (#3499); scene-editor tests start from a placed path. */
export const placedPath = [
  {
    id: 'path',
    kind: 'path' as const,
    points: [
      [0, 0, 0],
      [1, 0, 0],
    ] as [number, number, number][],
    width: 1,
  },
];
