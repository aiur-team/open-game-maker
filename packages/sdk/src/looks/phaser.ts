import type Phaser from 'phaser';

import type { LookWho, RuntimeLooks } from './index.js';

/** Where `createPhaserGame` leaves the looks for every scene. */
export const LOOKS_REGISTRY_KEY = 'gm.looks';

const MAX_COPIES = 8;
const AMOUNT = 0.9;

type Copy = { source: Phaser.Textures.Texture; texture: Phaser.Textures.Texture; tint: string };
/** The recoloured sheets of each game, least recently used first. */
const copiesOf = new WeakMap<Phaser.Textures.TextureManager, Map<string, Copy>>();

function recoloured(image: CanvasImageSource, width: number, height: number, tint: string): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d')!;
  /* A blend over a see-through pixel mixes in the blend's own colour, so soft edges are made nearly solid first. */
  for (let pass = 0; pass < 4; pass += 1) context.drawImage(image, 0, 0);
  const fill = (operation: GlobalCompositeOperation, colour: string) => {
    context.globalCompositeOperation = operation;
    context.fillStyle = colour;
    context.fillRect(0, 0, width, height);
  };
  fill('color', '#000000');
  fill('overlay', tint);
  context.globalCompositeOperation = 'source-over';
  context.globalAlpha = 1 - AMOUNT;
  context.drawImage(image, 0, 0);
  context.globalAlpha = 1;
  context.globalCompositeOperation = 'destination-in';
  context.drawImage(image, 0, 0);
  return canvas;
}

function copiesIn(manager: Phaser.Textures.TextureManager): Map<string, Copy> {
  const known = copiesOf.get(manager);
  if (known) return known;
  const made = new Map<string, Copy>();
  copiesOf.set(manager, made);
  /* A game that drops its sheets between levels drops their copies with them. */
  manager.on('removetexture', (removed: string) => {
    for (const [key, { source }] of made) {
      if (source.key !== removed) continue;
      made.delete(key);
      manager.remove(key);
    }
  });
  return made;
}

/** Adds the frames the copy lacks: a game may cut more frames from a sheet later. */
function copyFrames(source: Phaser.Textures.Texture, texture: Phaser.Textures.Texture): void {
  const frames = texture.frames as Record<string, Phaser.Textures.Frame>;
  for (const [name, frame] of Object.entries(source.frames as Record<string, Phaser.Textures.Frame>)) {
    if (frames[name]) continue;
    const twin = frame.clone();
    twin.texture = texture;
    twin.source = texture.source[frame.sourceIndex]!;
    twin.customData = frame.customData;
    twin.customPivot = frame.customPivot;
    twin.pivotX = frame.pivotX;
    twin.pivotY = frame.pivotY;
    frames[name] = twin;
  }
  texture.frameTotal = source.frameTotal;
  texture.firstFrame = source.firstFrame;
}

let warned = false;

/** A copy of a sheet in another colour, with the same frames. The browser draws it once per colour. */
function lookTexture(
  source: Phaser.Textures.Texture,
  tint: string,
  inUse: ReadonlySet<string>,
): Phaser.Textures.Texture | undefined {
  const { manager } = source;
  const copies = copiesIn(manager);
  const key = `${source.key}|look:${tint}`;
  let copy = copies.get(key);
  copies.delete(key);
  if (!copy) {
    if (source.source.some(({ image, isGLTexture, isRenderTexture }) => !image || isGLTexture || isRenderTexture)) {
      if (!warned) console.warn(`bindLookSprite: "${source.key}" has no picture to recolour and keeps its colour`);
      warned = true;
      return undefined;
    }
    const images = source.source.map(({ image, width, height }) =>
      recoloured(image as CanvasImageSource, width, height, tint),
    );
    const texture = manager.create(key, images as never)!;
    source.source.forEach(({ scaleMode }, index) => texture.source[index]!.setFilter(scaleMode));
    if (source.dataSource.length > 0) texture.setDataSource(source.dataSource.map(({ image }) => image) as never);
    copy = { source, texture, tint };
  }
  if (copy.texture.frameTotal !== source.frameTotal) copyFrames(source, copy.texture);
  copies.set(key, copy);
  for (const [oldKey, old] of copies) {
    if (copies.size <= MAX_COPIES) break;
    if (inUse.has(old.tint)) continue;
    copies.delete(oldKey);
    manager.remove(oldKey);
  }
  return copy.texture;
}

const bindings = new WeakMap<Phaser.GameObjects.Sprite, () => void>();

/** The own colours of bound sprites, with how many have each: their sheets stay while any of them shows one. */
const ownTints = new Map<string, number>();
const count = (tint: string | undefined, by: 1 | -1) => {
  if (!tint) return;
  const left = (ownTints.get(tint) ?? 0) + by;
  if (left > 0) ownTints.set(tint, left);
  else ownTints.delete(tint);
};

/**
 * Draws a sprite in the colour the creator chose for it, its kind, group or pack asset, and follows every change. It swaps
 * the sheet just before drawing, so `setTexture`, frames and animations work as before and the sprite's own tint stays
 * free for hit flashes. Binding a sprite again replaces what it was. It lets go when the sprite is destroyed, or when
 * the result is called.
 */
export function bindLookSprite(sprite: Phaser.GameObjects.Sprite, who: LookWho): () => void {
  const { scene } = sprite;
  /* A game's tests hand the pack helpers a scene with only what they draw with. */
  const looks = scene?.registry?.get(LOOKS_REGISTRY_KEY) as RuntimeLooks | undefined;
  if (!looks) return () => undefined;
  bindings.get(sprite)?.();
  let original: Phaser.Textures.Texture | undefined;
  let copy: Phaser.Textures.Texture | undefined;
  const show = (texture: Phaser.Textures.Texture) => sprite.setFrame(texture.get(sprite.frame.name), false, false);
  const reset = () => {
    /* A sheet the game removed has no frames to go back to. */
    if (original?.manager && copy && sprite.texture === copy) show(original);
    copy = undefined;
  };
  const draw = () => {
    if (!sprite.visible || !sprite.texture.manager || (copy && sprite.texture === copy)) return;
    const { tint } = looks.of(who);
    if (!tint) return;
    original = sprite.texture;
    copy = lookTexture(original, tint, new Set([...looks.tints(), ...ownTints.keys()]));
    if (copy) show(copy);
  };
  const stop = looks.onChange(reset);
  const release = () => {
    if (bindings.get(sprite) !== release) return;
    bindings.delete(sprite);
    count(who.tint, -1);
    stop();
    scene.events.off('prerender', draw);
    sprite.off('destroy', release);
    if (sprite.scene) reset();
  };
  bindings.set(sprite, release);
  count(who.tint, 1);
  scene.events.on('prerender', draw);
  sprite.once('destroy', release);
  return release;
}
