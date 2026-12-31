import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { SettingsResources } from './SettingsResources';

const useEnergy = vi.hoisted(() => vi.fn());
const account = vi.hoisted(() => ({ maker: true, gasUsed: null as number | null }));
vi.mock('../../lib/api/capability', () => ({ useCreatorCapability: () => account.maker }));
vi.mock('../../features/energy/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../features/energy/api')>()),
  useEnergy: useEnergy.mockImplementation(() => ({
    data: {
      sources: [
        { id: 'claude:week', usedPercent: 25 },
        { id: 'codex:week', usedPercent: 60, basis: 'estimate' },
        { id: 'fal', usedPercent: account.gasUsed },
      ],
    },
  })),
}));

afterEach(() => {
  cleanup();
  useEnergy.mockClear();
  account.maker = true;
  account.gasUsed = null;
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

it('shows Minerals and Gas as one bar that combines both', () => {
  account.gasUsed = 20;
  row();
  expect(screen.getAllByRole('progressbar')).toHaveLength(1);
  expect(screen.getByRole('progressbar', { name: 'Minerals and Gas left' })).toHaveAttribute('aria-valuenow', '60');
});

it('shows a player no row and never asks for figures the API refuses them', () => {
  account.maker = false;
  row();
  expect(screen.queryByRole('link')).toBeNull();
  expect(useEnergy).not.toHaveBeenCalled();
});
