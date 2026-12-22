import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { SettingsResources } from './SettingsResources';

const useEnergy = vi.hoisted(() => vi.fn());
const account = vi.hoisted(() => ({ maker: true }));
vi.mock('../../lib/api/capability', () => ({ useCreatorCapability: () => account.maker }));
vi.mock('../../features/energy/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../features/energy/api')>()),
  useEnergy: useEnergy.mockImplementation(() => ({
    data: {
      sources: [
        { id: 'claude:week', usedPercent: 25 },
        { id: 'codex:week', usedPercent: 60, basis: 'estimate' },
        { id: 'fal', usedPercent: null },
      ],
    },
  })),
}));

afterEach(() => {
  cleanup();
  useEnergy.mockClear();
  account.maker = true;
});

const row = () =>
  render(
    <MemoryRouter>
      <SettingsResources />
    </MemoryRouter>,
  );

it('shows the tightest known reading with its bar and leaves an unknown one out', () => {
  row();
  expect(screen.getByRole('link')).toHaveAttribute('href', '/settings/energy');
  // Kevin 12-16: every percentage carries a progress bar.
  expect(screen.getByRole('progressbar', { name: 'Minerals left' })).toHaveAttribute('aria-valuenow', '40');
  expect(screen.getByText('40%')).toBeVisible();
  expect(screen.queryByRole('progressbar', { name: 'Gas left' })).toBeNull();
});

it('shows a player no row and never asks for figures the API refuses them', () => {
  account.maker = false;
  row();
  expect(screen.queryByRole('link')).toBeNull();
  expect(useEnergy).not.toHaveBeenCalled();
});
