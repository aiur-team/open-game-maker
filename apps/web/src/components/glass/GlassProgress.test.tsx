import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { GlassProgress } from './Glass';

it('provides a dashed waiting treatment while retaining progress semantics', () => {
  render(<GlassProgress label="Art steps complete" value={0} tone="waiting" />);
  expect(screen.getByRole('progressbar', { name: 'Art steps complete' })).toHaveClass('ogm-progress-waiting');
});

it('glides to a new length, and jumps for people who asked for less motion', () => {
  const css = readFileSync(resolve(__dirname, 'glass.css'), 'utf8');
  expect(css).toMatch(/\.ogm-glass-progress > span \{[^}]*transition: width/);
  expect(css).toMatch(/prefers-reduced-motion: reduce\) \{\s*\.ogm-glass-progress > span \{\s*transition: none/);
});
