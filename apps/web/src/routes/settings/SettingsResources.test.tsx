import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { SettingsResources } from './SettingsResources';

vi.mock('../../features/energy/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../features/energy/api')>()),
  useEnergy: () => ({
    data: {
      sources: [
        { id: 'claude:week', usedPercent: 25 },
        { id: 'codex:week', usedPercent: 60, basis: 'estimate' },
        { id: 'fal', usedPercent: null },
      ],
    },
  }),
}));

afterEach(() => {
  cleanup();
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
