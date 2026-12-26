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
  expect([show(undefined), show(0.2), show(0.4), show(1), show(1, 0), show(1, 50), show(1, 100)]).toEqual([
    0, 5, 10, 25, 25, 63, 100,
  ]);
});

it('still shows the progress of a game alone when nothing else is known', () => {
  render(
    <LoadingLayer game={{ title: 'Goblin Cellar' }} load={{ phase: 'boot', loaded: 40, total: 100, done: false }} />,
  );
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '40');
});
