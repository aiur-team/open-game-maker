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
