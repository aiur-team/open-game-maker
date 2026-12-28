import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { AwayVote } from './AwayVote';

const NOW = 1_000_000;
const you = { userId: 'ann', playerIndex: 1, sessionId: 's' };
const vote = (yes: string[] = [], opensAt = NOW + 10_000) => ({
  epoch: 'e1',
  opensAt,
  away: [{ userId: 'ben', name: 'Ben' }],
  voters: ['ann', 'cleo'].map((userId) => ({ userId, name: userId, yes: yes.includes(userId) })),
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('shows every box grey for ten seconds, then opens only the one of this player', () => {
  const onVote = vi.fn();
  render(<AwayVote room={{ you, matchAway: vote() }} onVote={onVote} />);
  expect(screen.getByRole('group', { name: 'Go on without Ben?' })).toBeVisible();
  expect(screen.getByText('10')).toBeVisible();
  for (const box of screen.getAllByRole('checkbox')) expect(box).toBeDisabled();
  act(() => vi.advanceTimersByTime(9_400));
  expect(screen.getByText('1')).toBeVisible();
  act(() => vi.advanceTimersByTime(700));
  expect(screen.queryByText('0')).toBeNull();
  expect(screen.getByRole('checkbox', { name: 'cleo' })).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox', { name: 'ann' }));
  expect(onVote).toHaveBeenCalledExactlyOnceWith(true);
});

it('shows what the room says of the ticks, not what was pressed, and goes by the clock of the room', () => {
  const room = { you, matchAway: vote(['cleo']), serverOffsetMs: 10_000 };
  const view = render(<AwayVote room={room} onVote={vi.fn()} />);
  expect(screen.getByRole('checkbox', { name: 'cleo' })).toBeChecked();
  fireEvent.click(screen.getByRole('checkbox', { name: 'ann' }));
  expect(screen.getByRole('checkbox', { name: 'ann' })).not.toBeChecked();
  view.rerender(<AwayVote room={{ ...room, matchAway: vote(['ann', 'cleo']) }} onVote={vi.fn()} />);
  expect(screen.getByRole('checkbox', { name: 'ann' })).toBeChecked();
});
