import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { expect, it } from 'vitest';

/* #3365 (Kevin 2026-12-20): the pinned nav's dark top "fades" with no hard edges. The fade masks both the tint and the
   blur. On wide screens, a linear ramp that started at 60% drew a visible line across the background glows where its
   slope jumped. Each segment's slope must differ only a little from its neighbour's, and the fade must end at zero. */
const css = readFileSync(resolve(__dirname, '../../tokens.css'), 'utf8');

function fadeStops(): [alpha: number, at: number][] {
  const body = /--ogm-pinned-fade-stops:([\s\S]*?);/.exec(css)?.[1];
  if (!body) throw new Error('--ogm-pinned-fade-stops not found in tokens.css');
  // A stop without a position is the gradient's end (only the last stop needs this here).
  const stops = [...body.matchAll(/(rgb\(0 0 0(?: \/ ([\d.]+))?\)|#000|transparent)(?:\s+([\d.]+)%)?/g)].map(
    ([, colour, alpha, at]): [number, number] => [
      colour === 'transparent' ? 0 : alpha === undefined ? 1 : Number(alpha),
      at === undefined ? 100 : Number(at),
    ],
  );
  return [[stops[0]![0], 0], ...stops];
}

it('keeps the top of the pinned nav fully dark and fades it to nothing at the bottom', () => {
  const stops = fadeStops();
  expect(stops[1]).toEqual([1, 20]);
  expect(stops.at(-1)).toEqual([0, 100]);
});

it('eases the pinned nav fade with no sudden change of slope', () => {
  const stops = fadeStops();
  const slopes = stops.slice(1).map(([alpha, at], i) => (alpha - stops[i]![0]) / (at - stops[i]![1]));
  const jumps = slopes.slice(1).map((slope, i) => Math.abs(slope - slopes[i]!));
  // The old token (#000 60%, transparent) jumps by 0.025 per % at 60%; the eased curve stays under 0.01.
  expect(Math.max(...jumps)).toBeLessThan(0.01);
});

it('gives the bottom of a list that goes on the same fade, upwards (#3833)', () => {
  expect(css).toContain('--ogm-pinned-nav-fade: linear-gradient(to bottom, var(--ogm-pinned-fade-stops));');
  expect(css).toContain('--ogm-pinned-foot-fade: linear-gradient(to top, var(--ogm-pinned-fade-stops));');
});
