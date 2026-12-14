import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { parsePage } from '../src/docs/pages.js';

it.each([
  ['human', 'play'],
  ['agent', 'publishing'],
] as const)('explains shared Map maker saves in the %s %s guide', (audience, slug) => {
  const source = readFileSync(new URL(`../content/docs/${audience}/${slug}.md`, import.meta.url), 'utf8');
  const { body } = parsePage(audience, slug, source);

  expect(body).toMatch(/\bMap maker saves\b[^.]*\bshared\b/i);
});
