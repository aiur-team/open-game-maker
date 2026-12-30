import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { CogTools } from './GameTools';
import { loadAllWindows } from '../../../test/load-screens';

beforeAll(loadAllWindows);

vi.mock('../../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'staff' } } }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('opens a moderation-only cog without starting game activity requests', () => {
  const fetcher = vi.fn(async () => Response.json({}));
  vi.stubGlobal('fetch', fetcher);

  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <CogTools
          game={{ id: 'g1', ownerId: 'another-creator' }}
          managementTools={false}
          settings={<p>Moderation controls</p>}
          onEscape={() => {}}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );

  fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
  expect(screen.getByText('Moderation controls')).toBeVisible();
  expect(fetcher).not.toHaveBeenCalled();
});
