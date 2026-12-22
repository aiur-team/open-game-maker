import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import { GlassWorkCard } from './GlassWorkCard';
import { placeholderGradient, placeholderTurns } from './placeholder-gradient';

const css = readFileSync(resolve(process.cwd(), 'src/components/glass/glass-work-card-gradients.css'), 'utf8');
/* The two lights the stylesheet gives each gradient; gold and mint count as one, as they stand in for each other. */
const lights = Array.from({ length: 12 }, (_, index) => {
  const rule = css.split(`\n[data-fallback='${index}'] {`)[1]!.split('}')[0]!;
  return ['lead', 'second'].map((light) =>
    new RegExp(`--ph-${light}: var\\(--ph-(\\w+)\\)`).exec(rule)![1]!.replace(/warm|cool/, 'sun'),
  );
});
const leads = (ids: (string | undefined)[]) => {
  const turns = placeholderTurns(ids);
  return ids.map((id, row) => (id === undefined ? undefined : lights[placeholderGradient(id)]![turns[row] ? 1 : 0]));
};

it('never leads two neighbouring rows with the same colour', () => {
  /* A tiny seeded generator: every ordered pair and long runs of repeats turn up in 5,000 rows. */
  let seed = 1;
  const ids = Array.from({ length: 5000 }, () => String((seed = (seed * 48271) % 2147483647) % 4000));
  const colours = leads(ids);
  expect(colours.filter((colour, row) => row > 0 && colour === colours[row - 1])).toEqual([]);
  expect(leads(['8', '8', '8', '8'])).toEqual(['sun', 'violet', 'sun', 'violet']);
});

it('keeps the gradient of a row whose neighbour has a picture or another colour', () => {
  expect(placeholderTurns(['8', undefined, '8'])).toEqual([false, false, false]);
  expect(placeholderTurns(['415', '416', '417', '418'])).toEqual([false, false, false, false]);
});

it('marks a turned card and leaves its own gradient in place', () => {
  const { container } = render(<GlassWorkCard title="Ticket" variant="board" fallbackKey="8" fallbackTurned />);
  const still = container.querySelector('.ogm-work-card-media');
  expect(still).toHaveAttribute('data-fallback', '8');
  expect(still).toHaveAttribute('data-turned', 'true');
});
