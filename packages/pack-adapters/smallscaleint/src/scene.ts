import type { AssetCard, SceneDoc } from '@ogm/contracts';
import {
  isoMapToScene as toScene,
  isoSceneAdapter,
  sceneToIsoMap as toMap,
  type IsoSceneAdapter,
  type TiledIsoMap,
} from '@gm/sdk/iso';

/** The Phaser-free scene entry: the SDK's isometric scenes under this pack's adapter id. */
export {
  cellAt,
  cellCenter,
  gridAt,
  IMAGE_ANCHOR_Y as SCENE_IMAGE_ANCHOR_Y,
  SCENE_LAYERS,
  sceneDrawList,
  sceneExtent,
  SPAWN_ASSET,
  SPAWNS_LAYER,
  type SceneDrawPiece,
} from '@gm/sdk/iso';

export const SMALLSCALEINT_SCENE_ADAPTER = 'smallscaleint';
export type SmallScaleIntSceneAdapter = IsoSceneAdapter;

export function smallScaleIntSceneAdapter(cards: readonly AssetCard[] = []): SmallScaleIntSceneAdapter {
  return isoSceneAdapter(SMALLSCALEINT_SCENE_ADAPTER, cards);
}

export function isoMapToScene(json: TiledIsoMap, ids: { game: string; scene: string }): SceneDoc {
  return toScene(json, { ...ids, packAdapter: SMALLSCALEINT_SCENE_ADAPTER });
}

export function sceneToIsoMap(doc: SceneDoc): TiledIsoMap {
  return toMap(doc, SMALLSCALEINT_SCENE_ADAPTER);
}
