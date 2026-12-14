import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ScopeChoices } from '@ogm/contracts';
import { FontsStep } from './FontsStep';

vi.mock('./useFontPreview', () => ({ useFontPreview: () => 'preview' }));
afterEach(() => vi.unstubAllGlobals());

it('searches owned fonts and selects separate title and game text faces', async () => {
  const face = (id: string, family: string, weight: number, category = 'serif') => ({
    id,
    title: family,
    pack: { id: 'pack', title: 'Pack' },
    license: 'OFL',
    rights: { uses: ['in-game'] },
    font: { family, style: id, weight, italic: false, categories: [category] },
    previews: { source: `/api/catalog/${id}` },
  });
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          assets: [face('regular', 'Atlas', 400), face('bold', 'Atlas', 700), face('other', 'Beryl', 400, 'sans')],
          nextCursor: null,
        }),
      ),
    ),
  );
  function Harness() {
    const [value, setValue] = useState<NonNullable<ScopeChoices['fonts']>>({});
    return (
      <>
        <FontsStep title="My Game" subtitle="Adventure" value={value} onChange={setValue} />
        <output data-testid="choices">{JSON.stringify(value)}</output>
      </>
    );
  }
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Harness />
    </QueryClientProvider>,
  );
  const title = await screen.findByRole('region', { name: 'Title font' });
  expect(within(title).getByRole('button', { name: 'Dictate title font search' })).toBeInTheDocument();
  expect(within(title).getAllByLabelText('No AI reference or vision input').length).toBeGreaterThan(0);
  expect(within(title).getAllByLabelText('SIL Open Font License, free to use').length).toBeGreaterThan(0);
  fireEvent.change(within(title).getByLabelText('Search title fonts'), { target: { value: 'Atlas' } });
  expect(within(title).queryByRole('button', { name: 'Beryl' })).toBeNull();
  const titleSearch = within(title).getByRole('textbox', { name: 'Search title fonts' });
  fireEvent.click(within(title).getByRole('button', { name: 'Clear title font search' }));
  expect(titleSearch).toHaveValue('');
  expect(titleSearch).toHaveFocus();
  const serif = within(title).getByRole('button', { name: 'Serif' });
  fireEvent.click(serif);
  expect(serif).toHaveAttribute('aria-pressed', 'true');
  expect(within(title).queryByRole('button', { name: 'Beryl' })).toBeNull();
  fireEvent.click(within(title).getByRole('button', { name: 'Atlas' }));
  expect(screen.getByTestId('choices').textContent).toContain('regular');
  fireEvent.click(within(title).getByRole('button', { name: 'Bold Title' }));
  expect(screen.getByTestId('choices').textContent).toContain('bold');
  expect(screen.getByText('My Game', { selector: '.new-font-preview-title' })).toHaveStyle({ fontWeight: '700' });
  const text = screen.getByRole('region', { name: 'Game text font' });
  expect(within(text).getByRole('button', { name: 'Dictate game text font search' })).toBeInTheDocument();
  fireEvent.click(within(text).getByRole('button', { name: 'Beryl' }));
  await waitFor(() => expect(screen.getByTestId('choices').textContent).toContain('other'));
});

it('reports an empty font catalogue without inventing choices', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ assets: [], nextCursor: null }))));
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <FontsStep title="My Game" subtitle="Adventure" value={{}} onChange={() => {}} />
    </QueryClientProvider>,
  );
  expect(await screen.findByText('No usable fonts are available.')).toBeVisible();
  expect(screen.queryByRole('region', { name: 'Title font' })).toBeNull();
});

it('reports an unavailable catalogue and retries it on request', async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(new Response('', { status: 503 }))
    .mockResolvedValueOnce(new Response(JSON.stringify({ assets: [], nextCursor: null })));
  vi.stubGlobal('fetch', fetcher);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <FontsStep title="My Game" subtitle="Adventure" value={{}} onChange={() => {}} />
    </QueryClientProvider>,
  );
  expect(await screen.findByRole('alert')).toHaveTextContent('Fonts are unavailable.');
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByText('No usable fonts are available.')).toBeVisible();
  expect(fetcher).toHaveBeenCalledTimes(2);
});
