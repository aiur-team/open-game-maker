import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { NetSeat } from '@ogm/contracts';

import type { RoomSessionSnapshot } from './session';
import { roomNote, useRoomNote } from './useRoomNote';

const now = 1_000_000;
const seat = (index: number, name: string, connected: boolean): NetSeat => ({
  ...{ seat: index, userId: name.toLowerCase(), name, team: 0 },
  ...{ connected, ready: false, forfeited: false, spectator: false },
});
const inMatch = (seats: NetSeat[], more: Partial<RoomSessionSnapshot> = {}): RoomSessionSnapshot => ({
  ...{ status: 'connected', members: {}, phase: 'playing', epoch: 'one' },
  ...{ matchLobby: { seats, hasStarted: true }, ...more },
});
const matchPause = { by: 'sam', name: 'Sam', resumeAt: 0 };

beforeEach(() => vi.useFakeTimers({ now }));
afterEach(() => vi.useRealTimers());

it('says why the player is not in the room, and who paused once he is', () => {
  const note = (room: Partial<RoomSessionSnapshot>) =>
    roomNote({ status: 'connected', members: {}, ...room }, 'Goblin Cellar', now);
  expect(note({ status: 'connecting' })).toBe('Joining Goblin Cellar…');
  expect(note({ status: 'reconnecting', matchPause })).toBe('Reconnecting…');
  expect(note({ status: 'rejected', matchPause, rejection: { code: 'ROOM_ENDED' } })).toBe('Room ended');
  expect(note({ matchPause })).toBe('Paused by Sam');
  expect(note({})).toBeUndefined();
  expect(roomNote(undefined, 'Goblin Cellar', now)).toBeUndefined();
});

describe('a match that waits', () => {
  const alex = seat(0, 'Alex', true);
  const sam = seat(1, 'Sam', false);
  const note = (room: RoomSessionSnapshot) => roomNote(room, 'Goblin Cellar', now);

  it('names the missing player and the seconds left, also when somebody had paused', () => {
    expect(note(inMatch([alex, sam], { lostAt: { 1: now } }))).toBe('Waiting for Sam, 60 seconds');
    expect(note(inMatch([alex, sam], { lostAt: { 1: now - 18_000 }, matchPause }))).toBe('Waiting for Sam, 42 seconds');
    expect(note(inMatch([alex, sam], { lostAt: { 1: now - 59_500 } }))).toBe('Waiting for Sam, 1 second');
  });

  it('counts for the last of several, and gives no number that it does not know', () => {
    const kim = seat(2, 'Kim', false);
    expect(note(inMatch([alex, sam, kim], { lostAt: { 1: now - 30_000, 2: now - 5_000 } }))).toBe(
      'Waiting for Sam and Kim, 55 seconds',
    );
    expect(note(inMatch([alex, sam]))).toBe('Waiting for Sam');
    expect(note(inMatch([alex, sam], { lostAt: { 1: now - 61_000 } }))).toBe('Waiting for Sam');
  });

  it('waits for nobody in a lobby, for a player who is back, or for one who has lost his seat', () => {
    const lostAt = { 1: now };
    expect(note(inMatch([alex, sam], { epoch: '', lostAt, matchPause }))).toBe('Paused by Sam');
    expect(note(inMatch([alex, seat(1, 'Sam', true)], { lostAt, matchPause }))).toBe('Paused by Sam');
    expect(note(inMatch([alex, { ...sam, forfeited: true }], { lostAt }))).toBeUndefined();
  });

  it('counts down while the menu is open', () => {
    const room = inMatch([alex, sam], { lostAt: { 1: now }, matchPause });
    const { result, rerender } = renderHook(({ room }) => useRoomNote(room, 'Goblin Cellar'), {
      initialProps: { room: undefined as RoomSessionSnapshot | undefined },
    });
    act(() => void vi.advanceTimersByTime(10_000));
    expect(result.current).toEqual({ note: undefined, countdown: undefined });
    rerender({ room });
    expect(result.current.note).toBe('Waiting for Sam, 50 seconds');
    act(() => void vi.advanceTimersByTime(8_000));
    expect(result.current.note).toBe('Waiting for Sam, 42 seconds');
    const resumeAt = Date.now() + 3_000;
    rerender({ room: inMatch([alex, seat(1, 'Sam', true)], { matchPause: { ...matchPause, resumeAt } }) });
    expect(result.current).toEqual({ note: 'Paused by Sam', countdown: 3 });
    act(() => void vi.advanceTimersByTime(1_500));
    expect(result.current.countdown).toBe(2);
  });
});
