import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { ApiError } from '../../lib/api/client';
import { PlayFailure } from './PlayFailure';

afterEach(cleanup);

/* Kevin 2026-12-22 (#3834): "use logo + thumbnail bg blurred, never just a title text". */
it('shows a game that did not start as its logo over its blurred thumbnail, with what happened and a way on', () => {
  const onRetry = vi.fn();
  const game = { title: 'Goblin Cellar', logoUrl: '/logo.png', coverUrl: '/thumbnail.png' };
  const { container } = render(<PlayFailure game={game} code="ready-timeout" onRetry={onRetry} />);
  expect(container.querySelector('.game-loading-cover img')).toHaveAttribute('src', '/thumbnail.png');
  expect(container.querySelector('.game-loading-logo')).toHaveAttribute('src', '/logo.png');
  expect(screen.getByRole('alert')).toHaveTextContent(/^The game took too long to start\.Try again$/u);
  /* The thumbnail is darkened for the words, so they stay light in a light theme. */
  expect(screen.getByRole('alert')).toHaveAttribute('data-ogm-theme', 'dark');
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(onRetry).toHaveBeenCalledTimes(1);
});

it('names a game without a logo in front of its blurred thumbnail', () => {
  const { container } = render(
    <PlayFailure game={{ title: 'Goblin Cellar', coverUrl: '/thumbnail.png' }} code="crashed" onRetry={vi.fn()} />,
  );
  expect(container.querySelector('.game-loading-cover img')).toHaveAttribute('src', '/thumbnail.png');
  expect(screen.getByText('Goblin Cellar')).toHaveClass('game-loading-title');
  expect(screen.getByRole('alert')).toHaveTextContent(/^Goblin CellarThe game could not load\.Try again$/u);
});

it('keeps the plain dark page for a game the app knows nothing about', () => {
  const { container } = render(<PlayFailure game={{ title: '' }} onRetry={vi.fn()} />);
  expect(container.querySelector('.game-loading-cover')).toBeNull();
  expect(screen.getByRole('alert')).toHaveTextContent(/^The game could not load\.Try again$/u);
  expect(screen.getByRole('alert')).not.toHaveAttribute('data-ogm-theme');
});

it('says that editing is away when the makers’ server did not answer', () => {
  const away = new ApiError(503, { error: 'studio_unavailable' });
  const page = (editError: unknown) => <PlayFailure game={{ title: '' }} editError={editError} onRetry={vi.fn()} />;
  const { rerender } = render(page(away));
  expect(screen.getByRole('alert')).toHaveTextContent(/^Editing isn’t available right now\.Try again$/u);
  // The page asks again by itself, and has no error while it waits.
  rerender(page(null));
  expect(screen.getByRole('alert')).toHaveTextContent(/^Editing isn’t available right now\.Try again$/u);
});
