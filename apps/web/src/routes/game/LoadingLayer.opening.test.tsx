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
  const all = { runtime: 1, code: 1 };
  expect([
    show(undefined),
    show({ runtime: 0.5, code: 0 }),
    show({ runtime: 1, code: 0 }),
    show({ runtime: 1, code: 0.6 }),
    show(all),
    show(all, 0),
    show(all, 50),
    show(all, 100),
  ]).toEqual([0, 5, 10, 19, 25, 25, 63, 100]);
});

it('still shows the progress of a game alone when nothing else is known', () => {
  render(
    <LoadingLayer game={{ title: 'Goblin Cellar' }} load={{ phase: 'boot', loaded: 40, total: 100, done: false }} />,
  );
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '40');
});
