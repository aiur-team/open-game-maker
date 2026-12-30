import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { EditMenu } from './EditMenu';
import { loadAllWindows } from '../../test/load-screens';

beforeAll(loadAllWindows);

vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'u1' } } }) }));
vi.mock('../worker-builds/useWorkers', () => ({ useWorkers: () => ({ workers: [], loading: false, error: false }) }));
vi.mock('../build-chat/jobs', () => ({ useMyJobs: () => ({ jobs: [] }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('keeps focus in the Forks dialog opened from the edit menu', () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ forkedFrom: null, forkReleaseId: null, canOffer: false, forks: [], offers: [] })),
  );
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <EditMenu
          open
          onClose={vi.fn()}
          cards={[]}
          sessions={[]}
          decisions={[]}
          inbox={{ workers: [], reviews: [], commands: [], targets: [], error: false, incomplete: false }}
          gamePath="/g/g1"
          admin={false}
          signedIn
          signingOut={false}
          actions={[]}
          onQuestions={vi.fn()}
          onDecision={vi.fn()}
          onSignOut={vi.fn()}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Forks' }));
  expect(screen.getByRole('button', { name: 'Back to game' })).toHaveFocus();
});
