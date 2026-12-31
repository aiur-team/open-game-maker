import type { SceneDrawPiece, Sprites } from './pack';
import { spriteBounds } from './sprite-geometry';

type Turned = Pick<SceneDrawPiece, 'asset' | 'facing' | 'rotation'>;
/** Where a rendered model's image has its origin, and how large it is on the map. */
export type ImagePlace = { anchorX?: number; anchorY?: number; scale?: number };

const TURNS: Record<string, number> = { E: 0, N: 90, W: 180, S: 270 };

/** What a piece is drawn with: the side its game locked an image for, or else its model, turned. */
export function pieceSource(
  sprites: Sprites,
  piece: Turned,
): { image: string } | { model: string; rotation: number } | undefined {
  const asset = sprites[piece.asset];
  const image = asset?.facings[piece.facing] ?? (asset ? Object.values(asset.facings)[0] : undefined);
  if (image) return { image };
  return asset?.model ? { model: asset.model, rotation: piece.rotation ?? TURNS[piece.facing] ?? 0 } : undefined;
}

export const modelKey = ({ model, rotation }: { model: string; rotation: number }) => `${model}#${rotation}`;

/** Where the image of a piece goes on the map. */
export function imageBounds(
  piece: Pick<SceneDrawPiece, 'center' | 'anchorY' | 'scale'>,
  img: HTMLImageElement,
  preview: ImagePlace,
) {
  const scale = (piece.scale ?? 1) * (preview.scale ?? 1);
  const x = piece.center.x + (img.naturalWidth / 2 - (preview.anchorX ?? img.naturalWidth / 2)) * scale;
  return {
    scale,
    bounds: spriteBounds(
      { x, y: piece.center.y },
      preview.anchorY ?? piece.anchorY,
      { width: img.naturalWidth, height: img.naturalHeight },
      scale,
    ),
  };
}
