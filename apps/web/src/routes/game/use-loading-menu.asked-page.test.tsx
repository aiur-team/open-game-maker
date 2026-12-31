import { act, renderHook } from '@testing-library/react';
import { expect, it } from 'vitest';

import { GameMenuProvider, useGameMenu } from '../../app/GameMenu';
import { useLoadingMenu } from './use-loading-menu';

// A game's button for playing online leads to the page with Invite and Join; the player's own Menu button never does.
it('opens the page that the game asks for, once', () => {
  const { result } = renderHook(
    () => ({ menu: useGameMenu(), page: useLoadingMenu({ hosts: true, running: true }).runningPage }),
    { wrapper: GameMenuProvider },
  );
  act(() => result.current.menu.setOpen(true, 'more'));
  expect(result.current).toMatchObject({ menu: { open: true }, page: 'more' });
  act(() => result.current.menu.setOpen(false));
  expect(result.current.page).toBeUndefined();
  act(() => result.current.menu.setOpen(true));
  expect(result.current).toMatchObject({ menu: { open: true }, page: undefined });
});
