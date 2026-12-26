import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { LoadingLayer } from './LoadingLayer';

const game = { title: 'Goblin Cellar' };

afterEach(cleanup);

/* Kevin 2026-12-22 (#3834): "use logo + thumbnail bg blurred, never just a title text". */
it('names a game without a logo in front of its blurred thumbnail, and only once', () => {
  const view = render(<LoadingLayer game={{ ...game, coverUrl: '/thumbnail.png' }} />);
  expect(view.container.querySelector('.game-loading-cover img')).toHaveAttribute('src', '/thumbnail.png');
  expect(view.container.querySelector('.game-loading-logo-area')).toHaveTextContent('Goblin Cellar');
  /* Without a thumbnail either, the name does not stand blurred behind itself. */
  view.rerender(<LoadingLayer game={game} />);
  expect(view.container.querySelector('.game-loading-logo-area')).toHaveTextContent('Goblin Cellar');
  expect(view.container.querySelector('.game-loading-cover')).toHaveTextContent(/^$/u);
});

it('shows the logo over the thumbnail when no loading art brings the painted title', () => {
  const painted = { ...game, coverUrl: '/thumbnail.png', logoInArt: true, logoUrl: '/logo.png' };
  const view = render(<LoadingLayer game={painted} />);
  expect(view.container.querySelector('.game-loading-logo')).toHaveAttribute('src', '/logo.png');
  const landscape = '/api/v1/artifacts/media/d/game/build/media/landscape.png';
  view.rerender(<LoadingLayer game={{ ...painted, loadingUrls: { landscape } }} />);
  expect(view.container.querySelector('.game-loading-logo')).toBeNull();
  fireEvent.error(view.container.querySelector('.game-loading-art img')!);
  expect(view.container.querySelector('.game-loading-logo')).toHaveAttribute('src', '/logo.png');
});
