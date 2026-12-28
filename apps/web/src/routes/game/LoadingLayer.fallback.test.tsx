import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { LoadingLayer } from './LoadingLayer';

afterEach(cleanup);

const variant = (name: string) => ({
  width: 780,
  height: 1688,
  sources: {
    avif: [{ width: 780, path: `/${name}.avif` }],
    webp: [{ width: 780, path: `/${name}.webp` }],
    png: [{ width: 320, path: `/${name}.png` }],
  },
});

// #4281: WebKit downloads the <img>'s own src as well as the <source> it picks.
it('gives the loading art picture a WebP src, not the PNG copy', () => {
  const game = { title: 'Goblin Cellar', slotImages: { loading: { 'phone-portrait': variant('portrait') } } };
  const view = render(<LoadingLayer game={game} />);
  expect(view.container.querySelector('.game-loading-art img')).toHaveAttribute('src', '/portrait.webp');
});
