import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ScopeChoices } from '@ogm/contracts';
import { FontsStep } from './FontsStep';

const shell = { step: 8, total: 10, onBack() {}, onSkip() {}, onNext() {} };

vi.mock('./useFontPreview', () => ({ useFontPreview: () => 'preview' }));
afterEach(() => vi.unstubAllGlobals());

it('searches owned fonts and selects one styled game text face', async () => {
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
          assets: [
            face('regular', '{Atlas}', 400),
            face('bold', '{Atlas}', 700),
            face('other', 'Beryl', 400, 'sans'),
            {
              ...face('credited', 'Credited', 400),
              rights: { uses: ['in-game', 'style-reference'], attribution: 'Example author' },
            },
          ],
          nextCursor: null,
        }),
      ),
    ),
  );
  function Harness() {
    const [value, setValue] = useState<NonNullable<ScopeChoices['fonts']>>({});
    return (
      <>
        <FontsStep {...shell} value={value} onChange={setValue} />
        <output data-testid="choices">{JSON.stringify(value)}</output>
      </>
    );
  }
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Harness />
    </QueryClientProvider>,
  );
  const text = await screen.findByRole('region', { name: 'Game text font' });
  expect(within(text).getByRole('button', { name: 'Dictate game text font search' })).toBeInTheDocument();
  expect(within(text).queryAllByLabelText('No AI reference or vision input')).toHaveLength(0);
  // Tiles carry no licence tags (Kevin 12-17).
  expect(within(text).queryAllByLabelText('SIL Open Font License, free to use')).toHaveLength(0);
  expect(within(text).queryAllByLabelText('Credit the author')).toHaveLength(0);
  expect(within(text).getByRole('button', { name: 'Atlas' })).not.toHaveAttribute('title');
  expect(text.querySelector('.lic')).toBeNull();
  fireEvent.change(within(text).getByLabelText('Search game text fonts'), { target: { value: 'Atlas' } });
  expect(within(text).queryByRole('button', { name: 'Beryl' })).toBeNull();
  const fontSearch = within(text).getByRole('textbox', { name: 'Search game text fonts' });
  fireEvent.click(within(text).getByRole('button', { name: 'Clear game text font search' }));
  expect(fontSearch).toHaveValue('');
  expect(fontSearch).toHaveFocus();
  const serif = within(text).getByRole('button', { name: 'Serif' });
  fireEvent.click(serif);
  expect(serif).toHaveAttribute('aria-pressed', 'true');
  expect(within(text).queryByRole('button', { name: 'Beryl' })).toBeNull();
  fireEvent.click(within(text).getByRole('button', { name: 'Atlas' }));
  expect(screen.getByTestId('choices').textContent).toContain('regular');
  fireEvent.click(within(text).getByRole('button', { name: 'Bold Game text' }));
  expect(screen.getByTestId('choices').textContent).toContain('bold');
  expect(screen.getByText('Quest updated', { selector: '.sb' })).toHaveStyle({ fontWeight: '700' });
  expect(JSON.parse(screen.getByTestId('choices').textContent!)).toEqual({
    gameText: { assetId: 'bold', family: 'Atlas', bold: true, italic: false },
  });
  expect(screen.queryByRole('region', { name: 'Title font' })).toBeNull();
  expect(screen.queryByRole('group', { name: 'Font to edit' })).toBeNull();
});

it('opens with Alegreya game text and keeps an existing pick', async () => {
  const face = (id: string, family: string, category: string) => ({
    id,
    title: family,
    pack: { id: 'pack', title: 'Pack' },
    license: 'OFL',
    rights: { uses: ['in-game'] },
    font: { family, style: 'Regular', weight: 400, italic: false, categories: [category] },
    previews: { source: `/api/catalog/${id}` },
  });
  vi.stubGlobal(
    'fetch',
    vi.fn().mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            assets: [face('a', 'Abel', 'sans'), face('c', 'Cinzel', 'display'), face('g', 'Alegreya', 'serif')],
            nextCursor: null,
          }),
        ),
    ),
  );
  const onChange = vi.fn();
  const view = render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <FontsStep {...shell} value={{}} onChange={onChange} />
    </QueryClientProvider>,
  );
  await waitFor(() =>
    expect(onChange).toHaveBeenCalledWith({
      gameText: { assetId: 'g', family: 'Alegreya', bold: false, italic: false },
    }),
  );
  view.unmount();
  const kept = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <FontsStep {...shell} value={{ gameText: { assetId: 'a', bold: false, italic: false } }} onChange={kept} />
    </QueryClientProvider>,
  );
  await screen.findByRole('button', { name: 'Abel' });
  expect(screen.getByRole('button', { name: 'Abel' })).toHaveAttribute('aria-pressed', 'true');
  expect(kept).not.toHaveBeenCalled();
});

it('does not choose a font again after Skip has cleared it', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json({
        assets: [
          {
            id: 'g',
            title: 'Alegreya',
            pack: { id: 'pack', title: 'Pack' },
            license: 'OFL',
            rights: { uses: ['in-game'] },
            font: { family: 'Alegreya', style: 'Regular', weight: 400, italic: false, categories: ['serif'] },
            previews: { source: '/api/catalog/g' },
          },
        ],
        nextCursor: null,
      }),
    ),
  );
  const onChange = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const step = (value: Parameters<typeof FontsStep>[0]['value']) => (
    <QueryClientProvider client={client}>
      <FontsStep {...shell} value={value} onChange={onChange} />
    </QueryClientProvider>
  );
  const view = render(step({}));
  await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
  view.rerender(step(onChange.mock.calls[0]![0]));
  view.rerender(step({}));
  expect(await screen.findByRole('button', { name: 'Alegreya' })).toHaveAttribute('aria-pressed', 'false');
  expect(onChange).toHaveBeenCalledTimes(1);
});

it('reports an empty font catalogue without inventing choices', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ assets: [], nextCursor: null }))));
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <FontsStep {...shell} value={{}} onChange={() => {}} />
    </QueryClientProvider>,
  );
  expect(await screen.findByText('No usable fonts are available.')).toBeVisible();
  expect(screen.queryByRole('region', { name: 'Game text font' })).toBeNull();
});

it('shows the first usable fonts while later catalogue pages are still loading', async () => {
  let finish!: (response: Response) => void;
  const later = new Promise<Response>((resolve) => (finish = resolve));
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            assets: [
              {
                id: 'pixel',
                pack: { id: 'one', title: 'One' },
                license: 'OFL',
                rights: { uses: ['in-game'] },
                font: { family: '{PixelFlag}', style: 'Regular', weight: 400 },
                previews: { source: '/api/catalog/pixel' },
              },
            ],
            nextCursor: 'next',
          }),
        ),
      )
      .mockReturnValueOnce(later),
  );
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <FontsStep {...shell} value={{}} onChange={() => {}} />
    </QueryClientProvider>,
  );
  try {
    const text = await screen.findByRole('region', { name: 'Game text font' }, { timeout: 1_000 });
    expect(within(text).getByRole('button', { name: 'PixelFlag' })).toBeVisible();
    fireEvent.change(within(text).getByLabelText('Search game text fonts'), { target: { value: 'Weymouth' } });
    expect(within(text).getByRole('status')).toHaveTextContent('Loading more fonts');
    finish(
      new Response(
        JSON.stringify({
          assets: [
            {
              id: 'weymouth',
              pack: { id: 'one', title: 'One' },
              license: 'OFL',
              rights: { uses: ['in-game'] },
              font: { family: '{Weymouth Ribbon}', style: 'Regular', weight: 400 },
              previews: { source: '/api/catalog/weymouth' },
            },
          ],
          nextCursor: null,
        }),
      ),
    );
    expect(await within(text).findByRole('button', { name: 'Weymouth Ribbon' })).toBeVisible();
  } finally {
    finish(new Response(JSON.stringify({ assets: [], nextCursor: null })));
  }
});

it('reloads an interrupted partial catalogue when the step is revisited', async () => {
  let finishInterrupted!: (response: Response) => void;
  const interrupted = new Promise<Response>((resolve) => (finishInterrupted = resolve));
  const face = (id: string, family: string) => ({
    id,
    pack: { id: 'one', title: 'One' },
    license: 'OFL',
    rights: { uses: ['in-game'] },
    font: { family, style: 'Regular', weight: 400 },
    previews: { source: `/api/catalog/${id}` },
  });
  const page = (assets: ReturnType<typeof face>[], nextCursor: string | null) =>
    new Response(JSON.stringify({ assets, nextCursor }));
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(page([face('pixel', 'PixelFlag')], 'next'))
    .mockReturnValueOnce(interrupted)
    .mockResolvedValueOnce(page([face('pixel', 'PixelFlag')], 'next'))
    .mockResolvedValueOnce(page([face('weymouth', 'Weymouth Ribbon')], null));
  vi.stubGlobal('fetch', fetcher);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 10_000 } } });
  const step = (
    <QueryClientProvider client={client}>
      <FontsStep {...shell} value={{}} onChange={() => {}} />
    </QueryClientProvider>
  );
  try {
    const first = render(step);
    await screen.findAllByRole('button', { name: 'PixelFlag' });
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
    first.unmount();
    render(step);
    expect(await screen.findAllByRole('button', { name: 'Weymouth Ribbon' })).not.toHaveLength(0);
    expect(fetcher).toHaveBeenCalledTimes(4);
  } finally {
    finishInterrupted(page([], null));
  }
});

it('keeps loaded fonts usable when a later page fails and allows retrying', async () => {
  let finish!: (response: Response) => void;
  const later = new Promise<Response>((resolve) => (finish = resolve));
  const face = (id: string, family: string) => ({
    id,
    pack: { id: 'one', title: 'One' },
    license: 'OFL',
    rights: { uses: ['in-game'] },
    font: { family, style: 'Regular', weight: 400 },
    previews: { source: `/api/catalog/${id}` },
  });
  const first = () => new Response(JSON.stringify({ assets: [face('pixel', 'PixelFlag')], nextCursor: 'next' }));
  const second = (nextCursor: string | null) =>
    new Response(JSON.stringify({ assets: [face('weymouth', 'Weymouth Ribbon')], nextCursor }));
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(first())
    .mockResolvedValueOnce(second('next-again'))
    .mockReturnValueOnce(later)
    .mockResolvedValueOnce(first())
    .mockResolvedValueOnce(new Response('', { status: 503 }))
    .mockResolvedValueOnce(first())
    .mockResolvedValueOnce(second(null));
  vi.stubGlobal('fetch', fetcher);
  function Harness() {
    const [value, setValue] = useState<NonNullable<ScopeChoices['fonts']>>({});
    return <FontsStep {...shell} value={value} onChange={setValue} />;
  }
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Harness />
    </QueryClientProvider>,
  );
  try {
    const text = await screen.findByRole('region', { name: 'Game text font' });
    fireEvent.click(await within(text).findByRole('button', { name: 'Weymouth Ribbon' }));
    finish(new Response('', { status: 503 }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Some fonts are unavailable');
    expect(within(text).getByRole('button', { name: 'Weymouth Ribbon' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(5));
    expect(await screen.findByRole('alert')).toHaveTextContent('Some fonts are unavailable');
    expect(within(text).getByRole('button', { name: 'Weymouth Ribbon' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(7));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(within(text).getByRole('button', { name: 'Weymouth Ribbon' })).toHaveAttribute('aria-pressed', 'true');
  } finally {
    finish(new Response(JSON.stringify({ assets: [], nextCursor: null })));
  }
});

it('keeps a focused and selected font mounted when later pages sort ahead of it', async () => {
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  let finish!: (response: Response) => void;
  const later = new Promise<Response>((resolve) => (finish = resolve));
  const face = (family: string) => ({
    id: family,
    pack: { id: 'one', title: 'One' },
    license: 'OFL',
    rights: { uses: ['in-game'] },
    font: { family, style: 'Regular', weight: 400 },
    previews: { source: `/api/catalog/${family}` },
  });
  const initial = Array.from({ length: 36 }, (_, index) => face(`Zulu ${String(index).padStart(2, '0')}`));
  const earlier = Array.from({ length: 40 }, (_, index) => face(`Alpha ${String(index).padStart(2, '0')}`));
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ assets: initial, nextCursor: 'next' })))
      .mockReturnValueOnce(later),
  );
  function Harness() {
    const [value, setValue] = useState<NonNullable<ScopeChoices['fonts']>>({});
    return <FontsStep {...shell} value={value} onChange={setValue} />;
  }
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Harness />
    </QueryClientProvider>,
  );
  try {
    const text = await screen.findByRole('region', { name: 'Game text font' });
    const selected = within(text).getByRole('button', { name: 'Zulu 34' });
    fireEvent.click(selected);
    const focused = within(text).getByRole('button', { name: 'Zulu 35' });
    focused.focus();
    expect(focused).toHaveFocus();
    finish(new Response(JSON.stringify({ assets: earlier, nextCursor: null })));
    await waitFor(() => expect(within(text).getByRole('button', { name: 'Alpha 00' })).toBeVisible());
    expect(focused).toHaveFocus();
    expect(selected).toHaveAttribute('aria-pressed', 'true');
    expect(within(text).getByRole('region', { name: 'Game text choices' })).toHaveAccessibleDescription(
      'Showing 38 of 76 loaded fonts; scroll to show more.',
    );
  } finally {
    finish(new Response(JSON.stringify({ assets: [], nextCursor: null })));
  }
});

it('reports an unavailable catalogue and retries it on request', async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(new Response('', { status: 503 }))
    .mockResolvedValueOnce(new Response(JSON.stringify({ assets: [], nextCursor: null })));
  vi.stubGlobal('fetch', fetcher);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <FontsStep {...shell} value={{}} onChange={() => {}} />
    </QueryClientProvider>,
  );
  expect(await screen.findByRole('alert')).toHaveTextContent('Fonts are unavailable.');
  // No empty sample frame beside the message (#3256).
  expect(screen.queryByText('Quest updated')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByText('No usable fonts are available.')).toBeVisible();
  expect(fetcher).toHaveBeenCalledTimes(2);
});
