import { cellAt, cellCenter, gridAt, sceneExtent } from '@gm/sdk/iso';
import { SCENE_MODEL_PACK_ADAPTER, type SceneDoc, type ScenePackAdapter } from '@ogm/contracts/browser';
import type { Cell } from './edit';
import type { MapPack, SceneDrawPiece } from './pack';
import { ELEVATION_PIXELS_PER_UNIT } from './model-projection';

/** Grid placement for model scenes. Games still own model loading, collision and generation. */
export const modelSceneAdapter: ScenePackAdapter = {
  id: SCENE_MODEL_PACK_ADAPTER,
  facings: () => [],
  placement: () => 'cell',
  snap: ({ x, y }) => ({ x: Math.round(x), y: Math.round(y) }),
  brushes: () => [],
};

const SIDE_CELL = 64;

/** The pack for a level seen from the side: square cells, and a higher one is further up. */
export function fromTheSide(pack: MapPack): MapPack {
  const center = ({ x, y }: Cell) => ({ x: (x + 0.5) * SIDE_CELL, y: (y + 0.5) * SIDE_CELL });
  return {
    ...pack,
    isFixed: true,
    cellCenter: (_, cell) => center(cell),
    cellAt({ bounds }, point) {
      const [x, y] = [Math.floor(point.x / SIDE_CELL), Math.floor(point.y / SIDE_CELL)];
      const isOutside = bounds && (x < 0 || y < 0 || x >= bounds.width || y >= bounds.height);
      return isOutside ? undefined : { x, y };
    },
    extent({ bounds: { width, height } = { width: 16, height: 16 } }) {
      return { left: 0, top: 0, width: width * SIDE_CELL, height: height * SIDE_CELL };
    },
    draw: (doc) => pack.draw(doc).map((piece) => ({ ...piece, center: center(piece) })),
  };
}

export function modelPack(doc: SceneDoc): MapPack {
  let layer = Object.entries(doc.layers).find(([, value]) => value.kind === 'objects' && value.visible !== false)?.[0];
  if (!layer) {
    layer = 'objects';
    for (let suffix = 2; doc.layers[layer]; suffix++) layer = `objects-${suffix}`;
  }
  const extent = (scene: SceneDoc) => {
    if (scene.bounds) return sceneExtent(scene);
    const positions = Object.values(scene.objects).map(({ pose }) => {
      const point = cellCenter(scene, pose.x, pose.y);
      return { ...point, y: point.y - (pose.elevation ?? 0) * ELEVATION_PIXELS_PER_UNIT };
    });
    if (!positions.length) positions.push(cellCenter(scene, -4, -4), cellCenter(scene, 4, 4));
    const xs = positions.map(({ x }) => x);
    const ys = positions.map(({ y }) => y);
    const left = Math.min(...xs) - 256;
    const top = Math.min(...ys) - 256;
    return { left, top, width: Math.max(...xs) - left + 256, height: Math.max(...ys) - top + 256 };
  };
  return {
    adapter: modelSceneAdapter,
    groups: [layer],
    layerFor: () => layer,
    anchorY: 110,
    cellAt: (scene, point) => {
      if (scene.bounds) return cellAt(scene, point);
      const grid = gridAt(scene, point);
      return { x: Math.round(grid.x) || 0, y: Math.round(grid.y) || 0 };
    },
    cellCenter: (scene, point) => cellCenter(scene, point.x, point.y),
    extent,
    draw: (scene) =>
      Object.entries(scene.objects)
        .flatMap(([id, object]): SceneDrawPiece[] => {
          if (scene.layers[object.layer]?.visible === false) return [];
          const { x, y, elevation = 0 } = object.pose;
          const turn = ((Math.round((object.rotation ?? 0) / 90) % 4) + 4) % 4;
          const center = cellCenter(scene, x, y);
          center.y -= elevation * ELEVATION_PIXELS_PER_UNIT;
          return [
            {
              unit: `object:${id}`,
              layer: object.layer,
              cell: `${x},${y}`,
              x,
              y,
              asset: object.asset,
              facing: ['E', 'N', 'W', 'S'][turn]!,
              rotation: object.rotation ?? 0,
              center,
              anchorY: 110,
              depth: x + y + (scene.layers[object.layer]?.order ?? 0) / 100,
              floor: false,
            },
          ];
        })
        .sort((a, b) => a.depth - b.depth),
  };
}
