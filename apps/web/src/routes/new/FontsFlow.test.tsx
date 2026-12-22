import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import type { ScopeChoices } from '@ogm/contracts';
import { NewGameScreen } from './NewGameScreen';

vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: null }) }));
vi.mock('./catalog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./catalog')>()),
  useCatalog: () => ({ data: [] }),
  lookThumbnail: () => undefined,
  styleChoices: () => [],
  adjustStyleChoices: () => [],
}));
vi.mock('./useFontPreview', () => ({ useFontPreview: () => undefined }));
vi.mock('../../features/scope-chat', () => ({
  WizardScopeSession: ({ children }: { children: import('react').ReactNode }) => children,
  ScopeChat: ({ choices }: { choices: ScopeChoices }) => <output data-testid="scope">{JSON.stringify(choices)}</output>,
}));
afterEach(() => vi.unstubAllGlobals());

it('retains both font choices when moving back and sends them into the scope draft', async () => {
  const face = (id: string, family: string) => ({
    id,
    title: family,
    pack: { id: 'pack', title: 'Pack' },
    license: 'OFL',
    rights: { uses: ['in-game'] },
    font: { family, style: 'Regular', weight: 400, italic: false, categories: ['serif'] },
    previews: { source: `/api/catalog/${id}` },
  });
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ assets: [face('a', 'Atlas'), face('b', 'Beryl')], nextCursor: null })),
      ),
  );
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/new?step=fonts']}>
        <Routes>
          <Route path="/new" element={<NewGameScreen />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const title = await screen.findByRole('region', { name: 'Title font' });
  fireEvent.click(within(title).getByRole('button', { name: 'Atlas' }));
  fireEvent.click(
    within(screen.getByRole('region', { name: 'Game text font' })).getByRole('button', { name: 'Beryl' }),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  expect(await screen.findByRole('heading', { name: 'Sound' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
  expect(screen.getByRole('heading', { name: 'Logo' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
  // Skip on the Logo tab moves to the Background tab.
  fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
  expect(JSON.parse(screen.getByTestId('scope').textContent!).fonts).toEqual({
    title: { assetId: 'a', bold: false, italic: false },
    gameText: { assetId: 'b', bold: false, italic: false },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(
    within(screen.getByRole('region', { name: 'Title font' })).getByRole('button', { name: 'Atlas' }),
  ).toHaveAttribute('aria-pressed', 'true');
});
