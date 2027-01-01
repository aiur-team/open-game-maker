import { isSceneItemAsset } from '@ogm/contracts/browser';

import type { EditorScene } from '../api';
import { withBlocks, type Blocks } from '../map/blocks';
import { openingView } from '../map/opening-view';
import { packFor, type SceneDrawPiece, type Sprites } from '../map/pack';
import { imageBounds, modelKey, pieceSource, type ImagePlace } from '../map/piece-image';
import { sceneImageUrl } from '../scene-media';
import type { SceneModelPreview } from '../scenery-thumbnail-renderer';
import { sceneSprites } from './scene-work';

/** The row's picture is 52px; four times that is sharp on every screen. */
const SIZE = 208;
/** A cell is between 8 and 26px wide in the row: a large scene shows its middle. */
const CELL = [32, 104] as const;
const KEPT = 200;

type Drawn = ImagePlace & { img: HTMLImageElement };
const models = new Map<string, Promise<SceneModelPreview>>();

/** Scenes of one game share their models, so each is rendered once for all rows. */
function modelImage(source: { model: string; rotation: number }): Promise<SceneModelPreview> {
  const key = modelKey(source);
  let found = models.get(key);
  if (!found) {
    found = import('../scenery-thumbnail-renderer').then(({ renderSceneModel }) =>
      renderSceneModel(source.model, source.rotation, () => true),
    );
    found.catch(() => models.delete(key));
    models.set(key, found);
    if (models.size > KEPT) models.delete(models.keys().next().value!);
  }
  return found;
}

async function loadImage(url: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = sceneImageUrl(img, url);
  await img.decode();
  return img;
}

async function pieceImage(sprites: Sprites, piece: SceneDrawPiece): Promise<Drawn | undefined> {
  const source = pieceSource(sprites, piece);
  if (!source) return undefined;
  if ('image' in source) return { img: await loadImage(source.image) };
  const { image, ...place } = await modelImage(source);
  return { ...place, img: await loadImage(image) };
}

/** A scene as the map draws it, small. Null when there is nothing to show, or nothing here can draw it. */
export async function drawScenePicture(
  scene: EditorScene,
  signal: AbortSignal,
  blocks: Blocks = {},
): Promise<HTMLCanvasElement | null> {
  const { doc } = scene;
  const sprites = sceneSprites(scene, doc.packAdapter);
  const drawing = packFor(doc, sprites);
  const pack = drawing && withBlocks(drawing, blocks);
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  const pieces = pack?.draw(doc) ?? [];
  if (!pack || !context || pieces.length === 0) return null;

  const images = new Map<string, Drawn | undefined>();
  const keyOf = ({ asset, facing, rotation }: SceneDrawPiece) => [asset, facing, rotation].join();
  let failed: unknown;
  /* One at a time, so the open map's own pieces never wait for a whole list. */
  for (const piece of pieces) {
    if (images.has(keyOf(piece))) continue;
    signal.throwIfAborted();
    images.set(
      keyOf(piece),
      await pieceImage(sprites, piece).catch((error: unknown) => {
        failed = error;
        return undefined;
      }),
    );
  }
  signal.throwIfAborted();
  /* Read again the next time the list opens, instead of a picture with holes. */
  if (failed) throw failed;
  if (![...images.values()].some(Boolean) && !pieces.some(({ asset }) => isSceneItemAsset(asset))) return null;

  canvas.width = canvas.height = SIZE;
  const view = openingView(pack, doc, pieces, { width: SIZE, height: SIZE }, { top: 0, bottom: 0, cell: CELL });
  context.setTransform(view.scale, 0, 0, view.scale, view.x, view.y);
  /* The editor's board has the colours of its parts. */
  const style = getComputedStyle(document.querySelector('.ogm-board') ?? document.documentElement);
  const token = (name: string) => style.getPropertyValue(name).trim();
  for (const piece of pieces) {
    const drawn = images.get(keyOf(piece));
    if (!drawn) {
      pack.drawPlain?.(context, doc, piece, token);
      continue;
    }
    const { bounds } = imageBounds(piece, drawn.img, drawn);
    context.drawImage(drawn.img, bounds.x, bounds.y, bounds.width, bounds.height);
  }
  return canvas;
}
