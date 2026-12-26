import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import { expect, it, vi } from 'vitest';
import { VersionControls } from './VersionControls';

it('does not navigate away while a save checkpoint is locked', () => {
  function Location() {
    return <output>{useLocation().pathname}</output>;
  }
  render(
    <MemoryRouter initialEntries={['/g/game/merge']}>
      <Location />
      <VersionControls gameId="game" branchId="main" mode="play" canEdit onNavigate={() => false} />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Versions' }));
  fireEvent.click(screen.getByRole('button', { name: 'Releases' }));
  expect(screen.getByText('/g/game/merge')).toBeTruthy();
});

it.each(['Versions', 'Releases'])('waits for durable save completion before opening %s', async (destination) => {
  let finish!: (saved: boolean) => void;
  const checkpoint = vi.fn(() => new Promise<boolean>((resolve) => (finish = resolve)));
  function Location() {
    return <output>{useLocation().pathname}</output>;
  }
  render(
    <MemoryRouter initialEntries={['/g/game/merge']}>
      <Location />
      <VersionControls gameId="game" branchId="main" mode="play" canEdit onNavigate={checkpoint} />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole('button', { name: destination }));
  expect(screen.getByText('/g/game/merge')).toBeTruthy();
  await act(async () => finish(false));
  expect(screen.getByText('/g/game/merge')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: destination }));
  await act(async () => finish(true));
  await waitFor(() => expect(screen.getByText(`/g/game/${destination.toLowerCase()}`)).toBeTruthy());
});
