import type { SceneAtmosphere } from './focus/schema.js';

type Finish = { original: string; applied?: string };
const owners = new WeakMap<CSSStyleDeclaration, Finish>();

/** Phaser scenes and Three renderers can share a canvas while transitioning. */
export function ownPixelFinish(style: CSSStyleDeclaration) {
  const previous = owners.get(style);
  const finish: Finish =
    previous && previous.applied === style.imageRendering
      ? { original: previous.original, applied: previous.applied }
      : { original: style.imageRendering };
  owners.set(style, finish);

  const apply = (pixelArt: SceneAtmosphere['pixelArt']) => {
    if (owners.get(style) !== finish) return;
    if (pixelArt) {
      if (style.imageRendering !== finish.applied) finish.original = style.imageRendering;
      finish.applied = pixelArt.sharp ? 'pixelated' : 'auto';
      style.imageRendering = finish.applied;
    } else if (finish.applied !== undefined) {
      if (style.imageRendering === finish.applied) style.imageRendering = finish.original;
      finish.applied = undefined;
    }
  };

  return {
    apply,
    dispose() {
      if (owners.get(style) !== finish) return;
      apply(undefined);
      owners.delete(style);
    },
  };
}
