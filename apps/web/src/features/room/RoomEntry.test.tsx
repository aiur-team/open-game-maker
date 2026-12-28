import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { JoinRejection } from '@ogm/contracts';

import type { RoomSessionSnapshot } from './session';

import { RoomEntry, rejectionAction, roomNote } from './RoomEntry';

const cases: Array<[JoinRejection, string, string]> = [
  [
    { code: 'BUILD_MISMATCH', expected: { gameId: 'game', branchId: 'main', buildId: 'next' } },
    'The game was updated',
    'Reload',
  ],
  [{ code: 'ROOM_FULL', max: 4 }, 'Room is full (4)', 'Back to games'],
  [{ code: 'GRANT_INVALID' }, 'Ask for a new link', 'Back to games'],
  [{ code: 'GRANT_EXPIRED' }, 'Ask for a new link', 'Back to games'],
  [{ code: 'GRANT_REVOKED' }, 'Ask for a new link', 'Back to games'],
  [{ code: 'PROTOCOL_MISMATCH' }, 'The game needs to reload', 'Reload'],
];

describe('rejectionAction', () => {
  it.each(cases)('maps $code to stable copy and an action', (rejection, message, label) => {
    expect(rejectionAction(rejection)).toEqual({ message, label, reload: label === 'Reload' });
  });
});

it('tells the pause menu why the player is not in the room, and who paused once he is', () => {
  const matchPause = { by: 'u1', name: 'Sam', resumeAt: 0 };
  const note = (room: Partial<RoomSessionSnapshot>) =>
    roomNote({ status: 'connected', members: {}, ...room }, 'Goblin Cellar');
  expect(note({ status: 'connecting' })).toBe('Joining Goblin Cellar…');
  expect(note({ status: 'reconnecting', matchPause })).toBe('Reconnecting…');
  expect(note({ status: 'rejected', matchPause, rejection: { code: 'ROOM_ENDED' } })).toBe('Room ended');
  expect(note({ matchPause })).toBe('Paused by Sam');
  const decided = { ...matchPause, resumeAt: 3000, without: ['Sam', 'Ada'] };
  expect(note({ matchPause: decided })).toBe('Going on without Sam and Ada');
  expect(note({})).toBeUndefined();
  expect(roomNote(undefined, 'Goblin Cellar')).toBeUndefined();
});

it('renders joining and retry states without exposing the grant', () => {
  const onLeave = vi.fn();
  const { rerender } = render(<RoomEntry gameTitle="Goblin Cellar" onLeave={onLeave} status="connecting" />);
  expect(screen.getByRole('status')).toHaveTextContent('Joining Goblin Cellar…');

  rerender(
    <RoomEntry gameTitle="Goblin Cellar" onLeave={onLeave} rejection={{ code: 'GRANT_EXPIRED' }} status="rejected" />,
  );
  expect(screen.getByRole('status')).toHaveTextContent('Ask for a new link');
  fireEvent.click(screen.getByRole('button', { name: 'Back to games' }));
  expect(onLeave).toHaveBeenCalledOnce();
});

it('says what a late friend waits for, and lets him go', () => {
  const onLeave = vi.fn();
  render(<RoomEntry gameTitle="Goblin Cellar" onLeave={onLeave} status="waiting" />);
  expect(screen.getByRole('status')).toHaveTextContent('A match is running. You join when it ends.');
  fireEvent.click(screen.getByRole('button', { name: 'Back to games' }));
  expect(onLeave).toHaveBeenCalledOnce();
  // The pause menu, which he can open over it, says the same.
  expect(roomNote({ status: 'waiting', members: {} }, 'Goblin Cellar')).toBe(
    'A match is running. You join when it ends.',
  );
});
