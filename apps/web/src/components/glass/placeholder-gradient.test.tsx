import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import { GlassWorkCard } from './GlassWorkCard';
import { placeholderLooks } from './placeholder-gradient';

const css = readFileSync(resolve(process.cwd(), 'src/components/glass/glass-work-card-gradients.css'), 'utf8');
/* The two lights the stylesheet gives each gradient; gold and mint count as one, as they stand in for each other. */
const lights = Array.from({ length: 12 }, (_, index) => {
  const rule = css.split(`\n[data-fallback='${index}'] {`)[1]!.split('}')[0]!;
  return ['lead', 'second'].map((light) =>
    new RegExp(`--ph-${light}: var\\(--ph-(\\w+)\\)`).exec(rule)![1]!.replace(/warm|cool/, 'sun'),
  );
});
/* A tiny seeded generator: every pair of neighbours and long runs of repeats turn up in 5,000 rows. */
let seed = 1;
const ids = Array.from({ length: 5000 }, () => String((seed = (seed * 48271) % 2147483647) % 4000));
const lead = (look: ReturnType<typeof placeholderLooks>[number]) =>
  lights[look!['data-fallback']]![look!['data-turned'] ? 1 : 0];

it.each([
  ['random tickets', ids],
  ['tickets in order', Array.from({ length: 4000 }, (_, index) => String(index + 1))],
  ['one ticket over and over', ['8', '8', '8', '8']],
])('gives neighbours another style and another leading colour: %s', (_, rows) => {
  const looks = placeholderLooks(rows);
  const clashes = looks.filter(
    (look, row) =>
      row > 0 && (look!['data-style'] === looks[row - 1]!['data-style'] || lead(look) === lead(looks[row - 1])),
  );
  expect(clashes).toEqual([]);
});

it('mixes every style with every pair of colours, each about as often', () => {
  const seen = new Map<string, number>();
  for (let ticket = 1; ticket <= 4000; ticket += 1) {
    const look = placeholderLooks([String(ticket)])[0]!;
    for (const key of [look['data-style'], `${look['data-style']} ${look['data-fallback']}`])
      seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  const styles = [...seen].filter(([key]) => !key.includes(' '));
  expect(styles).toHaveLength(8);
  expect(seen.size).toBe(8 + 8 * 12);
  for (const [style, count] of styles) {
    expect(count, style).toBeGreaterThan(400);
    expect(count, style).toBeLessThan(600);
    expect(css).toContain(`[data-style='${style}'] {`);
  }
});

it('keeps the colours of a ticket in every list, and its style wherever no neighbour has it', () => {
  const own = ids.slice(0, 500).map((id) => placeholderLooks([id])[0]!);
  const listed = placeholderLooks(ids.slice(0, 500));
  expect(listed.map((look) => look!['data-fallback'])).toEqual(own.map((look) => look['data-fallback']));
  const changed = listed.filter((look, row) => look!['data-style'] !== own[row]!['data-style']);
  expect(changed.length).toBeLessThan(500 / 5);
  /* A picture between two rows keeps them apart. */
  expect(placeholderLooks(['8', undefined, '8'])).toEqual([
    placeholderLooks(['8'])[0],
    undefined,
    placeholderLooks(['8'])[0],
  ]);
});

it('paints a card in the look its list gives it', () => {
  const look = placeholderLooks(['8', '8'])[1];
  const { container } = render(<GlassWorkCard title="Ticket" variant="board" fallbackKey="8" fallbackLook={look} />);
  const still = container.querySelector('.ogm-work-card-media');
  expect(still).toHaveAttribute('data-fallback', '8');
  expect(still).toHaveAttribute('data-style', look!['data-style']);
  expect(still).toHaveAttribute('data-turned', 'true');
});
