import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { NetSeat } from '@ogm/contracts';

import { MatchWaiting } from './MatchWaiting';
import type { RoomSessionSnapshot } from './session';

const seat = (index: number, name: string): NetSeat =>
  ({
    seat: index,
    name,
    userId: `u${index}`,
    connected: true,
    ready: true,
    forfeited: false,
    spectator: false,
  }) as NetSeat;

function snapshot(extra: Partial<RoomSessionSnapshot> = {}): RoomSessionSnapshot {
  return {
    status: 'connected',
    members: {},
    matchLobby: { seats: [seat(0, 'Ann'), seat(1, 'Bo'), seat(2, 'Cy')], hasStarted: true, running: true },
    matchWaiting: [1],
    ...extra,
  } as RoomSessionSnapshot;
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it('shows nothing for a short wait, a ring at 0.3 s and the name at 1 s, and nothing once the match runs again', () => {
  const view = render(<MatchWaiting snapshot={snapshot()} />);
  act(() => vi.advanceTimersByTime(299));
  expect(screen.queryByRole('status')).toBeNull();
  act(() => vi.advanceTimersByTime(1));
  expect(screen.getByRole('status').textContent).toBe('');
  act(() => vi.advanceTimersByTime(700));
  expect(screen.getByRole('status').textContent).toBe('Waiting for Bo');

  view.rerender(<MatchWaiting snapshot={snapshot({ matchWaiting: [1, 2] })} />);
  expect(screen.getByRole('status').textContent).toBe('Waiting for Bo and Cy');

  view.rerender(<MatchWaiting snapshot={snapshot({ matchWaiting: undefined })} />);
  expect(screen.queryByRole('status')).toBeNull();
  view.rerender(<MatchWaiting snapshot={snapshot()} />);
  act(() => vi.advanceTimersByTime(299));
  expect(screen.queryByRole('status')).toBeNull();
});

it('leaves the wait to the room while the match is paused, or not running, or the connection is away', () => {
  for (const extra of [
    { matchPause: { by: 'u1', name: 'Bo', resumeAt: 0 } },
    { matchLobby: { seats: [], hasStarted: true, running: false } },
    { status: 'reconnecting' as const },
    { quiet: true },
  ]) {
    const view = render(<MatchWaiting snapshot={snapshot(extra)} />);
    act(() => vi.advanceTimersByTime(2_000));
    expect(screen.queryByRole('status')).toBeNull();
    view.unmount();
  }
});
