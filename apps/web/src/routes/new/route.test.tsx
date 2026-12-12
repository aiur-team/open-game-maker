import { fireEvent, render, screen } from '@testing-library/react';
import { cloneElement, useEffect, type ReactElement } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it, vi } from 'vitest';

const access = vi.hoisted(() => ({ capability: 'player' as 'player' | 'creator', failed: false, attested: true }));
const abandonDraft = vi.hoisted(() => vi.fn());
vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'user' } } }) }));
vi.mock('../admin/api', () => ({
  useAdminMe: () =>
    access.failed
      ? { data: undefined, isError: true }
      : { data: { user: { id: 'user' }, capability: access.capability }, isError: false, attested: access.attested },
}));
vi.mock('./NewGameScreen', () => ({
  NewGameScreen: () => {
    useEffect(() => abandonDraft, []);
    return (
      <label>
        Creation
        <input aria-label="Game title" />
      </label>
    );
  },
}));

import { route } from './route';

function newRoute() {
  return (
    <MemoryRouter initialEntries={['/new']}>
      <Routes>
        <Route path="/new" element={cloneElement(route.element as ReactElement)} />
        <Route path="/all" element={<p>Games</p>} />
      </Routes>
    </MemoryRouter>
  );
}

function renderNew() {
  return render(newRoute());
}

describe('new game route', () => {
  it('redirects a player who follows a creation link', async () => {
    access.capability = 'player';
    access.failed = false;
    access.attested = true;
    renderNew();
    expect(await screen.findByText('Games')).toBeVisible();
    expect(screen.queryByText('Creation')).toBeNull();
  });

  it('opens creation for a game maker', () => {
    access.capability = 'creator';
    access.failed = false;
    access.attested = true;
    renderNew();
    expect(screen.getByText('Creation')).toBeVisible();
  });

  it('does not expose creation when the account lookup fails', () => {
    access.capability = 'creator';
    access.failed = true;
    renderNew();
    expect(screen.queryByText('Creation')).toBeNull();
    expect(screen.queryByText('Games')).toBeNull();
  });

  it('does not expose creation from an unverified cached role', () => {
    access.capability = 'creator';
    access.failed = false;
    access.attested = false;
    renderNew();
    expect(screen.queryByRole('textbox', { name: 'Game title' })).toBeNull();
    expect(screen.queryByText('Games')).toBeNull();
  });

  it('keeps the same creator’s draft while the renewed session is being verified', () => {
    abandonDraft.mockClear();
    access.capability = 'creator';
    access.failed = false;
    access.attested = true;
    const { rerender } = renderNew();
    fireEvent.change(screen.getByRole('textbox', { name: 'Game title' }), { target: { value: 'Lantern Bay' } });

    access.attested = false;
    rerender(newRoute());
    expect(screen.queryByRole('textbox', { name: 'Game title' })).toBeNull();
    expect(abandonDraft).not.toHaveBeenCalled();

    access.attested = true;
    rerender(newRoute());
    expect(screen.getByRole('textbox', { name: 'Game title' })).toHaveValue('Lantern Bay');
  });

  it('keeps an opened wizard through an account lookup failure while hiding its controls', () => {
    abandonDraft.mockClear();
    access.capability = 'creator';
    access.failed = false;
    access.attested = true;
    const { rerender } = renderNew();
    fireEvent.change(screen.getByRole('textbox', { name: 'Game title' }), { target: { value: 'Lantern Bay' } });

    access.failed = true;
    rerender(newRoute());
    expect(screen.queryByRole('textbox', { name: 'Game title' })).toBeNull();
    expect(abandonDraft).not.toHaveBeenCalled();

    access.failed = false;
    rerender(newRoute());
    expect(screen.getByRole('textbox', { name: 'Game title' })).toHaveValue('Lantern Bay');
  });
});
