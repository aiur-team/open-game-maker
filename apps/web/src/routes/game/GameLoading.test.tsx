import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

import { GameMenuProvider, useGameMenu } from '../../app/GameMenu';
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
      <GameMenuProvider>
        <GameAccountLoading />
      </GameMenuProvider>
    </MemoryRouter>,
  );
  expect(screen.queryAllByText('Loading…')).toHaveLength(shown ? 1 : 0);
});

it('keeps a press on Menu during the wait for the pause menu of the game', () => {
  const menu = { current: undefined as ReturnType<typeof useGameMenu> | undefined };
  function Menu() {
    menu.current = useGameMenu();
    return null;
  }
  const view = (waiting: boolean) => (
    <MemoryRouter initialEntries={['/g/game']}>
      <GameMenuProvider>
        <Menu />
        {waiting ? <GameAccountLoading /> : null}
      </GameMenuProvider>
    </MemoryRouter>
  );
  const { rerender } = render(view(true));
  expect(menu.current).toMatchObject({ hostsPlayMenu: true, open: false });
  fireEvent.keyDown(document.body, { key: 'Escape' });
  expect(menu.current!.open).toBe(true);
  expect(screen.getByText('Loading…')).toBeInTheDocument();
  rerender(view(false));
  expect(menu.current).toMatchObject({ hostsPlayMenu: false, open: true });
});
