import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { LoadingLayer } from './LoadingLayer';

afterEach(cleanup);

it('fills the bar with what the app receives first, then with what the game reports, and never moves back', () => {
  const view = render(<LoadingLayer game={{ title: 'Goblin Cellar' }} />);
  const show = (opening: Parameters<typeof LoadingLayer>[0]['opening'], loaded?: number) => {
    const load = loaded === undefined ? undefined : { phase: 'boot' as const, loaded, total: 100, done: false };
    view.rerender(<LoadingLayer game={{ title: 'Goblin Cellar' }} opening={opening} load={load} />);
    return Number(screen.getByRole('progressbar').getAttribute('aria-valuenow'));
  };
  const code = { runtime: true, loaded: 1_000, total: 1_000 };
  expect([
    show(undefined),
    show({ runtime: false, loaded: 0, total: 0 }),
    show({ runtime: true, loaded: 0, total: 0 }),
    show({ runtime: true, loaded: 500, total: 1_000 }),
    show(code),
    show(code, 0),
    show(code, 50),
    show(code, 100),
  ]).toEqual([0, 2, 5, 15, 25, 25, 63, 100]);
});

it('still shows the progress of a game alone when nothing else is known', () => {
  render(
    <LoadingLayer game={{ title: 'Goblin Cellar' }} load={{ phase: 'boot', loaded: 40, total: 100, done: false }} />,
  );
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '40');
});
