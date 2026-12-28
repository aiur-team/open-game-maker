import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState, type RefObject } from 'react';

import type { AnimationStage } from '../../../components/glass/catalogue/animation-stage';
import { catalogueAsset, catalogueMediaUrl, cataloguePage, type Asset } from '../../../routes/catalogue/api';
import { idleClip, playableAnimations } from '../../../routes/catalogue/idle-clip';
import type { PlaceCard } from './cards';

/** A thing off its card, with nothing behind it, at any moment of its idle clip. */
export type Figure = {
  width: number;
  height: number;
  pixel?: boolean;
  paint(context: CanvasRenderingContext2D, seconds: number): void;
};

/** The side the catalogue pictures a model from (packages/asset-previews/src/page.ts). */
const SIDE = [1, 0.8, 1] as const;
/** The air around the boards' pictures of a thing, as a part of its size. */
const AIR = 0.05;

const lasting = { staleTime: 300_000, retry: false } as const;

/**
 * Loads what a card holds. WebGL gives a page few contexts and takes the oldest one away, which would be the running
 * game's, so every model is drawn on the one `studio` canvas and copied from there.
 */
export function useFigure(
  card: PlaceCard | undefined,
  studio: RefObject<HTMLCanvasElement | null>,
): Figure | undefined {
  // Without a picture there is nothing of it in the catalogue.
  const id = card?.attachment.image ? card.look : undefined;
  const { data: asset } = useQuery({
    queryKey: ['catalogue-asset', id],
    queryFn: ({ signal }) => catalogueAsset(id!, signal),
    enabled: id !== undefined,
    ...lasting,
  });
  const rigged = asset?.kind === 'model' && !!asset.rigId && !asset.sourceResources?.length;
  const clips = useQuery({
    queryKey: ['catalogue-related-animations', asset?.pack.id],
    queryFn: ({ signal }) => cataloguePage({ kind: 'animation', pack: asset!.pack.id }, null, signal),
    enabled: rigged,
    ...lasting,
  });
  const ready = !rigged || !clips.isPending;
  const animations = clips.data?.assets;
  const stage = useRef<AnimationStage>(undefined);
  const [loaded, setLoaded] = useState<{ id: string; figure: Figure }>();
  useEffect(
    () => () => {
      stage.current?.dispose();
      stage.current = undefined;
    },
    [],
  );
  useEffect(() => {
    if (!asset || !ready) return;
    let live = true;
    const model = async (canvas: HTMLCanvasElement, source: string): Promise<Figure | undefined> => {
      const { AnimationStage } = await import('../../../components/glass/catalogue/animation-stage');
      if (!live) return undefined;
      const view = (stage.current ??= new AnimationStage(canvas));
      view.lookFrom(...SIDE);
      const idle = rigged ? idleClip(asset.rigId, animations) : undefined;
      const still = async () => (live ? view.load(source, undefined, undefined, resources(asset)) : undefined);
      await (idle ? view.load(idle.source, idle.name, source).catch(still) : still());
      const area = live ? extent(canvas, view) : undefined;
      return (
        area && {
          width: area.width,
          height: area.height,
          paint(context, seconds) {
            view.render(seconds, true);
            context.drawImage(canvas, -area.x, -area.y);
          },
        }
      );
    };
    const source = catalogueMediaUrl(asset.previews.source);
    const figure = asset.kind === 'model' && source && studio.current ? model(studio.current, source) : sprite(asset);
    figure.then(
      (made) => live && made && setLoaded({ id: asset.id, figure: made }),
      () => {
        // Its picture or its icon stays.
      },
    );
    return () => {
      live = false;
    };
  }, [asset, animations, rigged, ready, studio]);
  return loaded?.id === id ? loaded?.figure : undefined;
}

/** What a model fills of the canvas while it idles, with its air. Nothing when there is nothing to see. */
function extent(canvas: HTMLCanvasElement, view: AnimationStage) {
  // The canvas has its size from the first render on.
  view.render(0, true);
  const { width, height } = canvas;
  const seen = Object.assign(document.createElement('canvas'), { width, height }).getContext('2d')!;
  for (let seconds = 0; seconds <= view.duration; seconds += Math.max(view.duration / 16, 0.1)) {
    view.render(seconds, true);
    seen.drawImage(canvas, 0, 0);
  }
  const { data } = seen.getImageData(0, 0, width, height);
  let [left, top, right, bottom] = [Infinity, Infinity, 0, 0];
  for (let index = 0; index < data.length / 4; index += 1) {
    if (!data[index * 4 + 3]) continue;
    const [x, y] = [index % width, Math.floor(index / width)];
    [left, top] = [Math.min(left, x), Math.min(top, y)];
    [right, bottom] = [Math.max(right, x + 1), Math.max(bottom, y + 1)];
  }
  if (right === 0) return undefined;
  const air = Math.round(AIR * Math.max(right - left, bottom - top));
  return { x: left - air, y: top - air, width: right - left + 2 * air, height: bottom - top + 2 * air };
}

const resources = (asset: Asset) =>
  (asset.sourceResources ?? []).flatMap((entry) => {
    const url = catalogueMediaUrl(entry.url);
    return url ? [{ path: entry.path, url }] : [];
  });

/** A sprite plays the animation named idle, or the only thing it does, such as a torch that burns. */
async function sprite({ sprite, previews }: Asset): Promise<Figure | undefined> {
  const source = catalogueMediaUrl(previews.sheet);
  const animations = playableAnimations(sprite);
  const animation = animations.find(({ name }) => /idle/i.test(name)) ?? animations[0];
  if (!source || !sprite || !animation) return undefined;
  const { frame_w: width, frame_h: height, cols, spacing_px: spacing = 0, margin_px: margin = 0 } = sprite.sheet;
  if (!(width > 0 && height > 0)) return undefined;
  const image = new Image();
  image.src = source;
  await image.decode();
  // The catalogue serves a pixel sheet enlarged.
  const scale = image.naturalWidth / (2 * margin + cols * width + (cols - 1) * spacing);
  return {
    width,
    height,
    pixel: true,
    paint(context, seconds) {
      const frame = animation.frames[Math.floor(seconds * animation.fps!) % animation.frames.length]!;
      const x = margin + (frame % cols) * (width + spacing);
      const y = margin + Math.floor(frame / cols) * (height + spacing);
      context.drawImage(image, x * scale, y * scale, width * scale, height * scale, 0, 0, width, height);
    },
  };
}
