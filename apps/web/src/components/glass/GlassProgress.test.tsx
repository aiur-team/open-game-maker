import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { GlassProgress } from './Glass';

it('provides a dashed waiting treatment while retaining progress semantics', () => {
  render(<GlassProgress label="Art steps complete" value={0} tone="waiting" />);
  expect(screen.getByRole('progressbar', { name: 'Art steps complete' })).toHaveClass('ogm-progress-waiting');
});
