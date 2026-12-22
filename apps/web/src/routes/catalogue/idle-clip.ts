import { catalogueMediaUrl, type Asset } from './api';

/** The clip a model idles in: one from its pack that is made for the same rig. */
export function idleClip(
  rigId: string | undefined,
  animations: readonly Asset[] = [],
): { source: string; name: string } | undefined {
  for (const entry of rigId ? animations : []) {
    if (entry.targetRigId !== rigId) continue;
    const source = catalogueMediaUrl(entry.previews.source);
    const clip = entry.clips?.find((candidate) => candidate.canonical === 'idle');
    if (source && clip) return { source, name: clip.name };
  }
  return undefined;
}

/** The animations of a sprite sheet that can play: they have a speed, and every frame is on the sheet. */
export function playableAnimations(sprite: Asset['sprite']) {
  const frames = (sprite?.sheet.cols ?? 0) * (sprite?.sheet.rows ?? 0);
  return (sprite?.animations ?? []).filter(
    (entry) =>
      entry.fps &&
      entry.fps > 0 &&
      entry.frames.length > 0 &&
      entry.frames.every((frame) => Number.isInteger(frame) && frame >= 0 && frame < frames),
  );
}
