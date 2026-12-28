import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RoomSessionSnapshot } from './session';
import { PAUSE_LIFT_WINDOW_MS, useMenuRoomPause } from './useMenuRoomPause';

type Props = {
  menuOpen: boolean;
  mode: 'play' | 'edit';
  paused: boolean;
  status?: RoomSessionSnapshot['status'];
  phase?: RoomSessionSnapshot['phase'];
  inLobby?: boolean;
  lobby?: 'app' | 'game';
  playsOn?: boolean;
};

function setup(initial: Props) {
  const send = vi.fn();
  const session = { send } as unknown as NonNullable<Parameters<typeof useMenuRoomPause>[0]['room']['session']>;
  const snapshot = (paused: boolean, status: Props['status'], phase: Props['phase'], inLobby = false) =>
    ({
      status: status ?? 'connected',
      phase: phase ?? 'playing',
      members: {},
      you: { userId: 'u1' },
      matchLobby: { seats: [{ userId: 'u1', connected: true }], hasStarted: !inLobby },
      ...(paused ? { matchPause: { by: 'u1' } } : {}),
    }) as unknown as RoomSessionSnapshot;
  const hook = renderHook(
    ({ menuOpen, mode, paused, status, phase, inLobby, lobby = 'app', playsOn }: Props) =>
      useMenuRoomPause({
        menuOpen,
        mode,
        roomId: 'room-1',
        room: { session, snapshot: snapshot(paused, status, phase, inLobby) },
        lobby,
        playsOn,
      }),
    { initialProps: initial },
  );
  return { send, rerender: hook.rerender, requestPause: hook.result.current.request, back: hook.result.current.back };
}

const resumes = (send: ReturnType<typeof vi.fn>) =>
  send.mock.calls.filter(([message]) => (message as { t: string }).t === 'match.resume.request').length;

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

// The editor's menu only closes (#1326): unless it lifts the pause it asked for, every other player stays frozen.
describe('room pause from the game menu', () => {
  // Such a game replaces a missing player, and the others must not stand still for one who reads a menu.
  it('never asks for a pause when the match goes on without a player', () => {
    const { send, requestPause } = setup({ menuOpen: true, mode: 'play', paused: false, playsOn: true });
    requestPause(true);
    expect(send).not.toHaveBeenCalled();
  });

  /*
   * The host opens the menu to invite players while the lobby is up. A pause there covers every guest's lobby with
   * the pause menu, so nobody can press Ready (#3370), and nothing lifts it in play mode. The same holds for a lobby
   * that the game shows itself (#3865).
   */
  it.each(['app', 'game'] as const)('asks for no pause in the %s lobby, and pauses once the match starts', (lobby) => {
    const { send, rerender } = setup({ menuOpen: true, mode: 'play', paused: false, inLobby: true, lobby });
    expect(send).not.toHaveBeenCalled();
    rerender({ menuOpen: true, mode: 'play', paused: false, inLobby: false, lobby });
    expect(send.mock.calls).toEqual([[{ t: 'match.pause.request' }]]);
  });

  it('deduplicates an immediate away request when the menu subsequently opens', () => {
    const { send, rerender, requestPause } = setup({ menuOpen: false, mode: 'play', paused: false });
    requestPause(true);
    expect(send.mock.calls).toEqual([[{ t: 'match.pause.request' }], [{ t: 'match.pause.request', away: true }]]);
    rerender({ menuOpen: true, mode: 'play', paused: false });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('upgrades an existing menu pause to an away hold only once', () => {
    const { send, requestPause } = setup({ menuOpen: true, mode: 'play', paused: false });
    requestPause(true);
    requestPause(true);
    expect(send.mock.calls).toEqual([[{ t: 'match.pause.request' }], [{ t: 'match.pause.request', away: true }]]);
  });

  it('sends a pending away hold after the room reconnects', () => {
    const { send, rerender, requestPause } = setup({
      menuOpen: true,
      mode: 'play',
      paused: false,
      status: 'connecting',
    });
    requestPause(true);
    expect(send).not.toHaveBeenCalled();
    rerender({ menuOpen: true, mode: 'play', paused: false, status: 'connected' });
    expect(send).toHaveBeenCalledWith({ t: 'match.pause.request', away: true });
  });

  it('registers an away hold while the room is still editing', () => {
    const { send, rerender, requestPause } = setup({ menuOpen: false, mode: 'play', paused: false, phase: 'editing' });
    requestPause(true);
    rerender({ menuOpen: true, mode: 'play', paused: false, phase: 'editing' });
    expect(send).toHaveBeenCalledWith({ t: 'match.pause.request', away: true });
    rerender({ menuOpen: true, mode: 'play', paused: false, phase: 'playing' });
    expect(send).toHaveBeenCalledTimes(2);
  });
  it('lifts the pause the editor menu asked for when the menu closes', () => {
    const { send, rerender } = setup({ menuOpen: true, mode: 'edit', paused: false });
    expect(send).toHaveBeenCalledWith({ t: 'match.pause.request' });
    rerender({ menuOpen: true, mode: 'edit', paused: true });
    rerender({ menuOpen: false, mode: 'edit', paused: true });
    expect(resumes(send)).toBe(1);
  });

  it('lifts a pause that lands just after a quick close', () => {
    const { send, rerender } = setup({ menuOpen: true, mode: 'edit', paused: false });
    rerender({ menuOpen: false, mode: 'edit', paused: false });
    expect(resumes(send)).toBe(0);
    vi.advanceTimersByTime(PAUSE_LIFT_WINDOW_MS - 1_000);
    rerender({ menuOpen: false, mode: 'edit', paused: true });
    expect(resumes(send)).toBe(1);
  });

  it("leaves a later pause alone: once the window passes, it is someone else's", () => {
    const { send, rerender } = setup({ menuOpen: true, mode: 'edit', paused: false });
    rerender({ menuOpen: false, mode: 'edit', paused: false });
    vi.advanceTimersByTime(PAUSE_LIFT_WINDOW_MS + 1_000);
    rerender({ menuOpen: false, mode: 'edit', paused: true });
    expect(resumes(send)).toBe(0);
  });

  it('asks again when reopened after a request that never landed', () => {
    const { send, rerender } = setup({ menuOpen: true, mode: 'edit', paused: false });
    rerender({ menuOpen: false, mode: 'edit', paused: false });
    vi.advanceTimersByTime(PAUSE_LIFT_WINDOW_MS + 1_000);
    rerender({ menuOpen: true, mode: 'edit', paused: false });
    expect(send.mock.calls.filter(([message]) => (message as { t: string }).t === 'match.pause.request')).toHaveLength(
      2,
    );
  });

  it("leaves the play panel's pause to its own Resume", () => {
    const { send, rerender } = setup({ menuOpen: true, mode: 'play', paused: true });
    rerender({ menuOpen: false, mode: 'play', paused: true });
    expect(resumes(send)).toBe(0);
  });
});

it('says that he is back without a Resume, and he may leave again', () => {
  const { send, requestPause, back } = setup({ menuOpen: true, mode: 'play', paused: false });
  requestPause(true);
  back();
  requestPause(true);
  expect(send.mock.calls.map(([message]) => (message as { away?: boolean }).away)).toEqual([
    undefined,
    true,
    false,
    true,
  ]);
});
