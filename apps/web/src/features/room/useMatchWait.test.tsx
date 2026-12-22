import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { GameMenuProvider, useGameMenu } from '../../app/GameMenu';
import type { GameFrameController } from '../editor/frame';
import type { RoomStatus } from '../../net/room-store';
import { useMatchWait } from './useMatchWait';

type Props = { status: RoomStatus; frameShown: boolean };

function setup(initialProps: Props) {
  const release = vi.fn();
  const holdPause = vi.fn(() => release);
  const frame = { holdPause } as unknown as GameFrameController;
  const awayHold = { current: false };
  const hook = renderHook(
    ({ status, frameShown }: Props) => {
      const { open, setOpen, setCloseLocked } = useGameMenu();
      const room = { snapshot: { status, members: {} } };
      const waits = useMatchWait({ room, frame, frameShown, awayHold, setCloseLocked, setMenuOpen: setOpen });
      return { open, setOpen, setCloseLocked, waits };
    },
    { initialProps, wrapper: GameMenuProvider },
  );
  return { ...hook, awayHold, holdPause, release };
}

it('takes away the pause menu that a player left locked, and lets him open it again', () => {
  const { awayHold, rerender, result } = setup({ status: 'connecting', frameShown: false });
  // He looked at another app while the game was loading.
  awayHold.current = true;
  act(() => result.current.setOpen(true));
  act(() => result.current.setCloseLocked(true));

  rerender({ status: 'waiting', frameShown: false });
  expect(result.current).toMatchObject({ open: false, waits: true });
  expect(awayHold.current).toBe(false);
  act(() => result.current.setOpen(true));
  expect(result.current.open).toBe(true);
});

it('stops the game from its first picture until the match is over', () => {
  const { holdPause, release, rerender, result } = setup({ status: 'waiting', frameShown: false });
  // The app takes a game without a first picture for a stalled one, and loads it again.
  expect(holdPause).not.toHaveBeenCalled();
  rerender({ status: 'waiting', frameShown: true });
  expect(holdPause).toHaveBeenCalledTimes(1);
  expect(release).not.toHaveBeenCalled();

  rerender({ status: 'connected', frameShown: true });
  expect(release.mock.calls).toEqual([[true]]);
  expect(result.current.waits).toBe(false);
});
