import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { LoadingLayer } from './LoadingLayer';

afterEach(cleanup);

it('does not fetch the cover while loading art covers it, and shows it when the art fails (#4272)', () => {
  const game = {
    title: 'Goblin Cellar',
    coverUrl: '/api/v1/artifacts/media/d/game/build/media/thumbnail.png',
    loadingUrls: { landscape: '/api/v1/artifacts/media/d/game/build/media/loading.png' },
  };
  const view = render(<LoadingLayer game={game} />);
  expect(view.container.querySelector('.game-loading-cover img')).toBeNull();

  fireEvent.error(view.container.querySelector('.game-loading-art img')!);
  expect(view.container.querySelector('.game-loading-cover img')).toHaveAttribute('src', game.coverUrl);
});

it('shows the cover of a game without loading art', () => {
  const view = render(<LoadingLayer game={{ title: 'Goblin Cellar', coverUrl: '/cover.png' }} />);
  expect(view.container.querySelector('.game-loading-cover img')).toHaveAttribute('src', '/cover.png');
});

it('shows the cover while the art loads when the layer is not hidden for it', async () => {
  const words = await import('../../features/live-preview/local-network');
  vi.spyOn(words, 'useLocalNetworkWords').mockReturnValue('Connecting on your network');
  const game = { title: 'Goblin Cellar', coverUrl: '/cover.png', loadingUrls: { landscape: '/art.png' } };
  const view = render(<LoadingLayer game={game} />);
  expect(view.container.querySelector('.game-loading-cover img')).toHaveAttribute('src', '/cover.png');
  vi.restoreAllMocks();
});
