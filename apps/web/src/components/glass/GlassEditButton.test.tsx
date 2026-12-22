import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';

import { GlassPlayButton } from './Glass';
import { GlassEditButton } from './GlassEditButton';

// Kevin 2026-12-18 (#3406): Edit is yellow everywhere, and a play button says "Play" whenever it has room.
it('draws Edit as the yellow create-tone circle with the pencil', () => {
  render(<GlassEditButton size="sm" className="extra" />);
  const edit = screen.getByRole('button', { name: 'Edit' });
  expect(edit).toHaveClass('ogm-glass-orb', 'ogm-tone-create', 'ogm-size-sm', 'extra');
  expect(edit.querySelector('.icon svg')).not.toBeNull();
  expect(edit).toHaveTextContent(/^$/);
});

it('draws the opened game’s Edit as a gold glass pill with the pencil alone', () => {
  render(<GlassEditButton wide />);
  const edit = screen.getByRole('button', { name: 'Edit' });
  expect(edit).toHaveClass('ogm-glass-button', 'ogm-tone-glassy', 'ogm-rim-tone', 'ogm-accent-create');
  expect(edit.querySelector('.icon svg')).not.toBeNull();
  expect(edit).toHaveTextContent(/^$/);
});

it('shows the filled triangle with the word Play on a pill and the triangle alone on a circle', () => {
  render(
    <>
      <GlassPlayButton wide className="pill" />
      <GlassPlayButton className="circle" />
      <GlassPlayButton wide aria-label="Resume" className="resume" />
    </>,
  );
  const [pill, circle] = screen.getAllByRole('button', { name: 'Play' });
  expect(pill).toHaveClass('pill');
  expect(pill).toHaveTextContent(/^Play$/);
  expect(circle).toHaveClass('circle');
  expect(circle).toHaveTextContent(/^$/);
  expect(screen.getByRole('button', { name: 'Resume' })).toHaveTextContent(/^Resume$/);
  for (const button of screen.getAllByRole('button'))
    expect(button.querySelector('svg path')).toHaveAttribute('fill', 'currentColor');
});
