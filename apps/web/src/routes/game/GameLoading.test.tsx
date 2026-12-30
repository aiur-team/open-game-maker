import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

import { LoadingLine } from '../../components/LoadingLine';
import { GameAccountLoading } from './GameLoading';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('waits before it shows, once for a wait that goes on in the next screen', () => {
  vi.useFakeTimers({ toFake: ['performance'], now: 0 });
  const delay = () => screen.getByRole('status').style.animationDelay;
  const view = render(<LoadingLine key="account" />);
  expect(delay()).toBe('400ms');
  vi.advanceTimersByTime(1_000);
  view.rerender(<LoadingLine key="game" />);
  expect(delay()).toBe('-600ms');
  view.unmount();
  vi.advanceTimersByTime(1_000);
  render(<LoadingLine />);
  expect(delay()).toBe('400ms');
});

it.each([
  ['/g/game?mode=edit', true],
  ['/g/game/versions', true],
  ['/g/game', false],
  ['/g/game?mode=play', false],
])('shows during the account check on %s: %s', (entry, shown) => {
  render(
    <MemoryRouter initialEntries={[entry]}>
      <GameAccountLoading />
    </MemoryRouter>,
  );
  expect(screen.queryAllByText('Loading…')).toHaveLength(shown ? 1 : 0);
});
