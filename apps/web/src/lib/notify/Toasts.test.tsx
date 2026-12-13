import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, expect, it } from 'vitest';

import { Toasts } from './Toasts';
import { dismissToast, notifyState, pushToast } from './slice';

afterEach(() => {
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
