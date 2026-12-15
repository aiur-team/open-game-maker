import { renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { roomInviteIdentity, useCloseMenuAfterCheckpoint, useRoomInviteActivation } from './save-navigation';
import { isRoomInviteHandoff, roomInviteDestination } from '../../features/room/invite-scope';

it('leaves the menu and frame available until a final checkpoint succeeds', async () => {
  let finish!: (saved: boolean) => void;
  const checkpoint = vi.fn(() => new Promise<boolean>((resolve) => (finish = resolve)));
  const setMenuOpen = vi.fn();
  const suppressed = { current: false };
  const view = renderHook(() => useCloseMenuAfterCheckpoint(checkpoint, suppressed, { current: true }, setMenuOpen));
  const first = view.result.current();
  expect(setMenuOpen).not.toHaveBeenCalled();
  finish(false);
  expect(await first).toBe(false);
  expect(setMenuOpen).not.toHaveBeenCalled();
  const second = view.result.current();
  finish(true);
  expect(await second).toBe(true);
  expect(suppressed.current).toBe(true);
  expect(setMenuOpen).toHaveBeenCalledWith(false);
  view.unmount();
});

it.each(['other account', 'other game', 'other route', 'unmounted'])(
  'does not activate a created room after changing to %s while the checkpoint is pending',
  async (changed) => {
    let finish!: (saved: boolean) => void;
    const closeMenu = vi.fn(() => new Promise<boolean>((resolve) => (finish = resolve)));
    const activateRoom = vi.fn();
    const room = {
      roomId: 'old-room',
      grant: 'old-grant',
      pin: { gameId: 'game', branchId: 'main', buildId: 'build' },
      roomsUrl: 'wss://rooms.test',
    };
    const view = renderHook(({ scope }) => useRoomInviteActivation('play', closeMenu, activateRoom, scope), {
      initialProps: { scope: 'account-a/game/route-a' },
    });
    const activation = view.result.current.onRoomCreated(room);
    if (changed === 'unmounted') view.unmount();
    else view.rerender({ scope: changed });
    finish(true);
    expect(await activation).toBe(false);
    expect(activateRoom).not.toHaveBeenCalled();
    if (changed !== 'unmounted') view.unmount();
  },
);

it('does not activate a room if the invite control unmounts during its checkpoint', async () => {
  let finish!: (saved: boolean) => void;
  const closeMenu = vi.fn(() => new Promise<boolean>((resolve) => (finish = resolve)));
  const activateRoom = vi.fn();
  const room = {
    roomId: 'old-room',
    grant: 'old-grant',
    pin: { gameId: 'game', branchId: 'main', buildId: 'build' },
    roomsUrl: 'wss://rooms.test',
  };
  const view = renderHook(() => useRoomInviteActivation('play', closeMenu, activateRoom, 'account/game/route'));
  let inviteMounted = true;
  const activation = view.result.current.onRoomCreated(room, () => inviteMounted);
  inviteMounted = false;
  finish(true);
  expect(await activation).toBe(false);
  expect(activateRoom).not.toHaveBeenCalled();
  view.unmount();
});

it('hands an invitation to a reused editing room before its pinned build finishes loading', () => {
  const room = {
    roomId: 'existing-room',
    grant: 'grant',
    pin: { gameId: 'game', branchId: 'main', buildId: 'previous-build' },
    roomsUrl: 'wss://rooms.test',
  };
  const before = roomInviteIdentity(true, 'owner/session', 'main', 'current-build', undefined, {
    pathname: '/g/game',
    search: '?mode=edit',
    key: 'before',
  });
  const after = roomInviteIdentity(
    true,
    'owner/session',
    'main',
    'current-build',
    room.roomId,
    {
      pathname: '/g/game',
      search: '?mode=edit&v=main&room=existing-room',
      key: 'after',
    },
    { pin: room.pin },
  );
  expect(isRoomInviteHandoff({ scope: before!, room, handoff: roomInviteDestination(before, room) }, after)).toBe(true);
});
