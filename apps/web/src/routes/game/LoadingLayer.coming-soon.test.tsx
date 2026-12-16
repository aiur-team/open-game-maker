import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { LoadingLayer } from './LoadingLayer';

afterEach(cleanup);

it('marks only a coming-soon loading logo for the shared treatment', () => {
  const game = { title: 'Goblin Cellar', logoUrl: '/logo.webp', releaseState: 'coming_soon' as const };
  const view = render(<LoadingLayer game={game} />);
  expect(view.container.querySelector('.game-loading-layer')).toHaveAttribute('data-coming-soon');
  expect(view.container.querySelector('.game-loading-logo')).toHaveAttribute('src', '/logo.webp');

  view.rerender(<LoadingLayer game={{ ...game, releaseState: 'released' }} />);
  expect(view.container.querySelector('.game-loading-layer')).not.toHaveAttribute('data-coming-soon');
});
