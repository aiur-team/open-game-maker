import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ReviewMatrix } from './ReviewMatrix';
import { rawControls } from '../../test/library-controls';

const rows = [
  {
    id: 'walk',
    label: 'Walk',
    cells: [
      { optionId: 'original-walk', label: 'Original walk', media: { url: '/original-walk.png' }, original: true },
      { optionId: 'walk-v1', label: 'Walk variation 1', media: { url: '/walk-1.png' } },
      { optionId: 'walk-v2', label: 'Walk variation 2', media: { url: '/walk-2.png' } },
    ],
  },
  {
    id: 'jump',
    label: 'Jump',
    cells: [
      { optionId: 'original-jump', label: 'Original jump', media: { url: '/original-jump.png' }, original: true },
      { optionId: 'jump-v1', label: 'Jump variation 1', media: { url: '/jump-1.png' } },
      { optionId: 'jump-v2', label: 'Jump variation 2', media: { url: '/jump-2.png' } },
    ],
  },
];

it('renders two rows, votes inline and in the enlarged view, and records a note', () => {
  const onVote = vi.fn();
  render(<ReviewMatrix rows={rows} votes={{}} onVote={onVote} />);
  expect(screen.getAllByRole('region').length).toBeGreaterThanOrEqual(2);
  expect(screen.queryByRole('button', { name: 'Like Original walk' })).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: 'Like Walk variation 1' }));
  expect(onVote).toHaveBeenCalledWith('walk-v1', { verdict: 'like' });

  fireEvent.click(screen.getByRole('button', { name: 'Enlarge Walk variation 2' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Note for Walk variation 2' }), {
    target: { value: 'keep the cape' },
  });
  fireEvent.click(screen.getAllByRole('button', { name: 'Like Walk variation 2' })[1]!);
  expect(onVote).toHaveBeenCalledWith('walk-v2', { note: 'keep the cape' });
  expect(onVote).toHaveBeenLastCalledWith('walk-v2', { verdict: 'like', note: 'keep the cape' });
});

it('builds the votes, the note and the enlarged view from the UI library', () => {
  render(<ReviewMatrix rows={rows} votes={{ 'walk-v1': { verdict: 'like' } }} onVote={vi.fn()} />);
  expect(screen.getByRole('button', { name: 'Like Walk variation 1' })).toHaveClass('ogm-glass-orb', 'ogm-tone-go');
  expect(screen.getByRole('button', { name: 'Dislike Walk variation 1' })).toHaveClass(
    'ogm-glass-orb',
    'ogm-tone-glass',
  );
  expect(screen.getByRole('button', { name: 'Add note for Walk variation 1' })).toHaveClass('ogm-glass-orb');
  fireEvent.click(screen.getByRole('button', { name: 'Enlarge Walk variation 2' }));
  expect(screen.getByRole('dialog', { name: 'Walk variation 2' })).toHaveClass('ogm-glass-sheet');
  expect(screen.getByRole('textbox', { name: 'Note for Walk variation 2' })).toHaveClass('ogm-glass-input');
  expect(screen.getByRole('button', { name: 'Close' })).toHaveClass('ogm-glass-button');
  /* The picture itself is the enlarge control (left in place: no library media button). */
  expect(rawControls(document.body, ['.review-matrix-media'])).toEqual([]);
});
