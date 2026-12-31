import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { rawControls } from '../../../test/library-controls';

import { VersionControls } from './VersionControls';

describe('VersionControls', () => {
  /* Versions and releases belong to the game's maker; a player or another user only plays. */
  it('shows nothing to someone who cannot edit the game', () => {
    render(
      <MemoryRouter>
        <VersionControls gameId="game" branchId="main" mode="play" />
      </MemoryRouter>,
    );
    expect(screen.queryByRole('group', { name: 'Versions and releases' })).not.toBeInTheDocument();
  });

  it('offers read-only version navigation to QA', () => {
    render(
      <MemoryRouter>
        <VersionControls gameId="game" branchId="main" mode="play" canViewVersions />
      </MemoryRouter>,
    );
    expect(screen.getByRole('button', { name: 'Versions' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Releases' })).toBeVisible();
  });

  it('keeps version navigation out of the fixed editor chrome', () => {
    const { rerender } = renderControls('edit');

    expect(screen.queryByRole('group', { name: 'Versions and releases' })).not.toBeInTheDocument();

    rerender(
      <MemoryRouter>
        <VersionControls gameId="game" branchId="main" mode="play" canEdit />
      </MemoryRouter>,
    );
    expect(screen.getByRole('group', { name: 'Versions and releases' })).toBeVisible();
  });

  it('closes its containing menu before either play navigation', () => {
    const onNavigate = vi.fn();
    const view = render(
      <MemoryRouter>
        <VersionControls gameId="game" branchId="main" mode="play" canEdit onNavigate={onNavigate} />
      </MemoryRouter>,
    );

    const controls = within(view.container);
    fireEvent.click(controls.getByRole('button', { name: 'Versions' }));
    fireEvent.click(controls.getByRole('button', { name: 'Releases' }));

    expect(onNavigate).toHaveBeenCalledTimes(2);
  });
});

function renderControls(mode: 'play' | 'edit') {
  return render(
    <MemoryRouter>
      <VersionControls gameId="game" branchId="main" mode={mode} />
    </MemoryRouter>,
  );
}

// Kevin, 2026-12-22: "i dont think we need versions, releases, catalogue in game mode".
it('stays out of the menu while the game is played', () => {
  const at = (path: string) => (
    <MemoryRouter key={path} initialEntries={[path]}>
      <VersionControls gameId="game" branchId="main" mode="play" canEdit canViewVersions />
    </MemoryRouter>
  );
  const { rerender } = render(at('/g/game'));
  expect(screen.queryByRole('button')).toBeNull();
  rerender(at('/g/game/versions'));
  expect(screen.getByRole('group', { name: 'Versions and releases' })).toBeVisible();
});

// Core #2423: menu rows from the library, with drawn icons rather than text glyphs.
it('draws the version and release shortcuts as library menu rows', () => {
  render(
    <MemoryRouter>
      <VersionControls gameId="game" branchId="main" mode="play" canEdit />
    </MemoryRouter>,
  );
  for (const name of ['Versions', 'Releases']) {
    const row = screen.getByRole('button', { name });
    expect(row).toHaveClass('ogm-glass-menu-item');
    expect(row.querySelector('.mf-tint svg')).not.toBeNull();
  }
  expect(rawControls()).toEqual([]);
});
