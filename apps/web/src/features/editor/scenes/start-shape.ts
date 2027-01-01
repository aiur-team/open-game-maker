import { parseCells } from '@gm/sdk/nav';
import type { SceneDoc } from '@ogm/contracts/browser';

import { put } from '../map/edit';
import { canDraw, type MapPack, type Sprites } from '../map/pack';

/** What a character of the rows lays down: an asset, and the item whose card it is. */
export type StartTiles = Readonly<Record<string, { item: string; asset: string } | undefined>>;

/** A scene with a shape in its middle. The same scene, when none of it can be drawn. */
export function withShape(
  doc: SceneDoc,
  pack: MapPack,
  sprites: Sprites,
  rows: readonly string[],
  tiles: StartTiles,
): SceneDoc {
  const { width, height } = doc.bounds ?? { width: 0, height: 0 };
  const left = Math.floor((width - Math.max(...rows.map((row) => row.length))) / 2);
  const top = Math.floor((height - rows.length) / 2);
  return parseCells(rows).reduce((drawn, { x, y, mark }) => {
    const tile = tiles[mark];
    if (!tile || !canDraw(pack, sprites[tile.asset])) return drawn;
    return put(drawn, pack, { x: left + x, y: top + y }, tile.asset, tile.item)?.doc ?? drawn;
  }, doc);
}
