import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';

import { AgentsTab } from './AgentsTab';

const work = vi.hoisted(() => ({ workers: [] as { ticket: string; running: boolean }[] }));
vi.mock('../activity/useActivityGames', () => ({
  useActivityGames: () => ({ games: [{ id: 'g1' }], creatorId: 'u1' }),
}));
vi.mock('../../features/worker-builds/useWorkers', () => ({ useWorkers: () => work }));
vi.mock('../../lib/api/capability', () => ({ useCapability: () => ({ data: undefined }) }));
vi.mock('./SettingsAgents', () => ({ SettingsAgents: () => null }));

it('says how many agents work now, and nothing when none does', () => {
  const page = () => (
    <MemoryRouter>
      <AgentsTab />
    </MemoryRouter>
  );
  const { rerender } = render(page());
  expect(screen.getByRole('link')).toHaveTextContent(/^Working now$/);
  work.workers = [
    { ticket: '1', running: true },
    { ticket: '2', running: false },
    { ticket: '3', running: true },
  ];
  rerender(page());
  expect(screen.getByRole('link', { name: 'Working now, 2 agents' })).toHaveTextContent('2');
});
