import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import { AssetBrowser } from './AssetBrowser';
import type { BrowseParams } from './data';

afterEach(() => vi.unstubAllGlobals());

const asset = (id: string) => ({
  id,
  title: id,
  kind: 'model',
  pack: { id: 'nature', title: 'Nature' },
  license: 'CC0',
  rights: { uses: ['in-game'], attribution: null },
  previews: { thumb: `/api/catalog/${id}.webp` },
});

function Catalogue({ query }: { query: string }) {
  const [path, setPath] = useState<readonly string[]>([]);
  return <AssetBrowser query={query} initialPath={path} onPathChange={setPath} />;
}

it('keeps what a search found while the next words load, and narrows it to one branch in place', async () => {
  const asked: BrowseParams[] = [];
  const waiting: (() => void)[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).includes('get-session')) return Response.json(null);
      if (String(url).endsWith('/packs')) return Response.json({ packs: [{ id: 'nature', title: 'Nature' }] });
      if (!String(url).endsWith('/browser')) return Response.json([]);
      const body = JSON.parse(String(init?.body)) as BrowseParams;
      asked.push(body);
      if (body.q === 'tree house') await new Promise<void>((resolve) => waiting.push(resolve));
      return Response.json({
        trail: [],
        categories: [],
        found: body.path.length
          ? []
          : [
              { id: 'visual', label: 'Visual', count: 1 },
              { id: 'audio', label: 'Audio', count: 1 },
            ],
        assets: [asset(body.q!)],
        packs: { nature: 1 },
        nextCursor: null,
      });
    }),
  );
  const client = new QueryClient();
  const view = (query: string) => (
    <QueryClientProvider client={client}>
      <Catalogue query={query} />
    </QueryClientProvider>
  );
  const { rerender } = render(view('tree'));
  await screen.findByRole('button', { name: 'Review tree' });
  expect(screen.getByRole('button', { name: 'Filter' })).toBeEnabled();

  rerender(view('tree house'));
  await waitFor(() => expect(waiting).not.toHaveLength(0));
  expect(screen.getByRole('button', { name: 'Review tree' })).toBeVisible();
  expect(screen.queryByText('Loading assets…')).toBeNull();
  waiting.forEach((answer) => answer());
  await screen.findByRole('button', { name: 'Review tree house' });

  rerender(view('tree'));
  fireEvent.click((await screen.findAllByRole('button', { name: 'Audio' }))[0]!);
  await waitFor(() => expect(asked.at(-1)).toMatchObject({ path: ['audio'], q: 'tree', results: true }));
});
