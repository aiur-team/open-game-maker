import { parseCells } from '@gm/sdk/nav';
import type { SceneDoc } from '@ogm/contracts';

const ITEMS: Record<string, string> = { '#': 'floor', w: 'wall', o: 'opening', s: 'start' };

/** A scene as the map saves it, from a drawing with a row for each line of cells. */
export const drawn = (rows: readonly string[], scene = 'scene-1'): SceneDoc => ({
  ...{ schemaVersion: 1, game: 'game', scene, packAdapter: 'models-3d', hd2d: {} },
  layers: { objects: { kind: 'objects', order: 0 } },
  objects: Object.fromEntries(
    parseCells(rows)
      .filter(({ mark }) => mark !== '.')
      .map(({ x, y, mark }) => [
        `object-${x}-${y}`,
        { asset: `item:${ITEMS[mark]}`, layer: 'objects', pose: { x, y }, props: { item: ITEMS[mark] } },
      ]),
  ),
});
