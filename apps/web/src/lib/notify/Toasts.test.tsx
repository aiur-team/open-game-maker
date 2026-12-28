import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

import { Toasts } from './Toasts';
import { askToast, dismissToast, holdToast, notifyState, pushToast } from './slice';

afterEach(() => {
  vi.useRealTimers();
  for (const toast of notifyState().toasts) dismissToast(toast.id);
  cleanup();
});

it('shows each toast as a library GlassToast (core #2423)', () => {
  const { container } = render(<Toasts />);
  act(() => pushToast('Saved'));
  const toast = container.querySelector('.notify-stack > div');
  expect(toast).toHaveTextContent('Saved');
  expect(toast).toHaveClass('ogm-glass-toast', 'ogm-glass-pane');
});

it.each(['click', 'Enter'])('opens the notified game and dismisses the toast on %s', (input) => {
  render(
    <MemoryRouter>
      <Toasts />
      <Routes>
        <Route path="/" element={null} />
        <Route path="/play/g_forest" element={<h1>Forest road play view</h1>} />
      </Routes>
    </MemoryRouter>,
  );
  const announcements = screen.getByRole('status');
  expect(announcements).toBeEmptyDOMElement();
  act(() => pushToast('Forest road is ready to try', { gameId: 'g_forest', title: 'Forest road' }));
  const play = screen.getByRole('button', { name: 'Play Forest road' });
  expect(screen.getByRole('status')).toBe(announcements);
  expect(announcements).toHaveTextContent('Forest road is ready to try');
  expect(announcements).not.toContainElement(play);
  expect(play).toHaveClass('ogm-glass-orb', 'ogm-tone-go');
  if (input === 'Enter') fireEvent.keyDown(play, { key: input });
  else fireEvent.click(play);
  expect(screen.getByRole('heading', { name: 'Forest road play view' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Play Forest road' })).toBeNull();
});

it('announces a build without adding a Play control over an active game', () => {
  render(<Toasts playActions={false} />);
  act(() => pushToast('Forest road is ready to try', { gameId: 'g_forest', title: 'Forest road' }));
  expect(screen.getByRole('status')).toHaveTextContent('Forest road is ready to try');
  expect(screen.queryByRole('button', { name: 'Play Forest road' })).toBeNull();
});

it('asks with buttons that each take the notice away, and stays until one is pressed (core #4302)', () => {
  vi.useFakeTimers();
  render(<Toasts />);
  const tryAgain = vi.fn();
  const startOver = vi.fn();
  act(() => {
    askToast('Your save could not be opened', [
      { label: 'Try again', choose: tryAgain },
      { label: 'Start over', choose: startOver },
    ]);
  });
  act(() => vi.advanceTimersByTime(60_000));
  expect(screen.getByRole('status')).toHaveTextContent('Your save could not be opened');
  expect(document.querySelector('.notify-stack > .notify-choices')).toHaveClass(
    'ogm-glass-toast',
    'ogm-toast-actionable',
    'notify-stays',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Start over' }));
  expect(startOver).toHaveBeenCalledOnce();
  expect(tryAgain).not.toHaveBeenCalled();
  expect(notifyState().toasts).toEqual([]);
});

it('keeps a toast that says how things are for as long as they are so', () => {
  vi.useFakeTimers();
  render(<Toasts />);
  let letGo!: () => void;
  act(() => {
    letGo = holdToast('Not saved yet');
    pushToast('Refused');
  });
  act(() => vi.advanceTimersByTime(60_000));
  expect(notifyState().toasts.map(({ text }) => text)).toEqual(['Not saved yet']);
  act(() => letGo());
  expect(notifyState().toasts).toEqual([]);
});

it('never stacks the same words (three failed saves showed three "Save failed" toasts, 12-23)', () => {
  render(<Toasts />);
  act(() => {
    pushToast('Save failed');
    pushToast('Save failed');
    pushToast('Save failed');
    pushToast('Saved on this device; waiting to sync');
  });
  expect(notifyState().toasts.map(({ text }) => text)).toEqual([
    'Save failed',
    'Saved on this device; waiting to sync',
  ]);
  act(() => dismissToast(notifyState().toasts[0]!.id));
  act(() => pushToast('Save failed'));
  expect(notifyState().toasts.map(({ text }) => text)).toEqual([
    'Saved on this device; waiting to sync',
    'Save failed',
  ]);
});
