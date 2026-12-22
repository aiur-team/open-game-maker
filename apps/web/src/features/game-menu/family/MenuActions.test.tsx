import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';

import { MenuActions } from './MenuActions';

it('pairs Play and the red exit-door Leave action in the editor menu', () => {
  render(
    <MemoryRouter>
      <MenuActions
        play={{ id: 'play', label: 'Play', icon: 'play', onSelect: vi.fn() }}
        games={{ id: 'games', label: 'Games', icon: 'games', onSelect: vi.fn(), disabled: true }}
        onClose={vi.fn()}
      />
    </MemoryRouter>,
  );
  const play = screen.getByRole('button', { name: 'Play' });
  const leave = screen.getByRole('button', { name: 'Leave game' });
  expect(play).toHaveClass('ogm-glass-button', 'ogm-tone-go', 'ogm-size-lg');
  expect(leave).toHaveClass('ogm-glass-button', 'ogm-tone-danger', 'ogm-size-lg', 'ogm-retain-danger');
  expect(leave).toBeDisabled();
  expect([...play.parentElement!.children]).toEqual([play, leave]);
  expect(leave.textContent).toBe('');
  expect(leave.querySelector('path[d^="M5 21V5l8-2"]')).toBeInTheDocument();
});
