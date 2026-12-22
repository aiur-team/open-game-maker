import type { Hd2dQuality } from '../hd2d/quality.js';

export function effectCapacity(quality: Hd2dQuality, max: number): number {
  if (quality === 'off') return 0;
  if (quality === 'high') return max;
  if (quality === 'low') return Math.min(max, Math.max(1, Math.floor(max / 2)));
  return Math.min(max, Math.max(1, Math.floor(max / 4)));
}
