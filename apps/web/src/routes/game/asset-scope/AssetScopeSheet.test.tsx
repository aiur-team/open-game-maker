import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Outlet, Route, Routes, useLocation } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

import { rawControls } from '../../../test/library-controls';
import { AssetScopeSheet } from './AssetScopeSheet';

afterEach(() => vi.unstubAllGlobals());

const empty = { artists: [], styles: [], packs: [], subpacks: [] };
const none = { version: 1, include: empty, exclude: empty };
const kenney = { id: 'kenney', label: 'Kenney', packs: 1, assets: 1 };
const small = { scope: none, artists: [kenney], styles: [], packs: [] };

/** Answers the scope's address with what the test says; a signed-out session and a game for the rest. */
function answer(scope: (init?: RequestInit) => Response | Promise<Response>) {
  const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('get-session')) return Response.json(null);
    return url.endsWith('/assets/scope') ? scope(init) : Response.json({ id: 'game', title: 'Sample' });
  });
  vi.stubGlobal('fetch', fetcher);
  return {
    writes: () =>
      fetcher.mock.calls.filter(([, init]) => init?.method === 'PUT').map(([, init]) => JSON.parse(String(init!.body))),
    reads: () => fetcher.mock.calls.filter(([url, init]) => String(url).endsWith('/assets/scope') && !init?.method),
  };
}

function Page({ access }: { access?: object }) {
  const { pathname, search } = useLocation();
  return (
    <>
      <output>{pathname + search}</output>
      <Outlet context={access} />
    </>
  );
}

function open(access?: object) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/g/game/assets/scope?mode=edit']}>
        <Routes>
          <Route path="/g/:gameId/assets" element={<Page access={access} />}>
            <Route path="scope" element={<AssetScopeSheet />} />
          </Route>
          <Route path="/g/:gameId" element={<p>Game</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return client;
}

const button = (name: string) => screen.getByRole('button', { name });
const press = (name: string) => fireEvent.click(button(name));
const closed = async () => {
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.getByText('/g/game/assets?mode=edit')).toBeInTheDocument();
};

it('shows artists and styles by their own art, cycles a tile and saves catalogue IDs', async () => {
  const pack = (artist: string, style: string, previews: object | null) => ({
    artist,
    styles: [style],
    subpacks: [],
    previews,
  });
  const server = answer((init) =>
    init?.method === 'PUT'
      ? Response.json({ scope: JSON.parse(String(init.body)).scope })
      : Response.json({
          scope: none,
          artists: [
            { id: 'kaykit', label: 'KayKit', packs: 1, assets: 10 },
            { ...kenney, packs: 3 },
          ],
          styles: [
            { id: 'kenney-lowpoly-3d', label: 'Kenney low poly', packs: 2, assets: 35 },
            { id: 'kenney-tiny', label: 'Kenney Tiny', packs: 1, assets: 10 },
          ],
          packs: [
            pack('kenney', 'kenney-lowpoly-3d', { thumb: '/api/catalog/assets/kit/media/thumb' }),
            pack('kenney', 'kenney-tiny', null),
            pack('kenney', 'kenney-lowpoly-3d', { sheet: '/api/catalog/assets/village/media/sheet' }),
            pack('kaykit', 'kaykit', { thumb: 'https://example.test/thumbnail.png' }),
          ],
        }),
  );
  open();
  const first = await screen.findByRole('button', { name: 'Kenney, 3 packs' });
  expect(screen.getByRole('dialog', { name: 'Allowed assets' })).toHaveAttribute('aria-modal', 'true');
  expect(button('Artists')).toHaveAttribute('aria-pressed', 'true');
  // The board has these two.
  expect(screen.getByRole('group', { name: 'Scope by' }).children).toHaveLength(2);
  expect([...first.querySelectorAll('img')].map((image) => image.getAttribute('src'))).toEqual([
    '/api/catalog/assets/kit/media/thumb',
    '/api/catalog/assets/village/media/sheet',
  ]);
  expect(button('KayKit, 1 pack').querySelector('img')).toBeNull();
  fireEvent.click(first);
  expect(button('Kenney, 3 packs, included')).toHaveAttribute('aria-pressed', 'true');

  press('Styles');
  expect(screen.queryByRole('button', { name: /^KayKit/u })).toBeNull();
  const lowPoly = button('Low-poly 3D, 2 packs');
  expect(lowPoly).toHaveTextContent('Kenney');
  const states = [1, 2, 3].map(() => {
    fireEvent.click(lowPoly);
    return lowPoly.getAttribute('data-scope-state');
  });
  expect(states).toEqual(['included', 'excluded', null]);
  fireEvent.error(lowPoly.querySelector('img')!);
  fireEvent.error(lowPoly.querySelector('img')!);
  expect(lowPoly.querySelector('.catalogue-image-fallback')).toBeInTheDocument();
  press('Kenney Tiny, 1 pack');
  press('Kenney Tiny, 1 pack, included');
  expect(button('Kenney Tiny, 1 pack, excluded')).toBeInTheDocument();
  expect(rawControls()).toEqual([]);

  press('Save');
  await closed();
  expect(server.writes()).toEqual([
    {
      scope: {
        version: 1,
        include: { ...empty, artists: ['kenney'] },
        exclude: { ...empty, styles: ['kenney-tiny'] },
      },
    },
  ]);
});

it('shows a pack rule beside its artist, so nobody is held by one they cannot see, and takes it out', async () => {
  const castle = {
    id: 'castle-kit',
    title: 'Castle Kit',
    artist: 'kenney',
    styles: [],
    subpacks: [{ id: 'castle-kit/walls', label: 'walls' }],
    previews: null,
  };
  const saved = {
    ...none,
    include: { ...empty, packs: ['castle-kit', 'left-the-catalogue'] },
    exclude: { ...empty, subpacks: ['castle-kit/walls'] },
  };
  const server = answer((init) =>
    init?.method === 'PUT'
      ? Response.json({ scope: JSON.parse(String(init.body)).scope })
      : Response.json({
          ...small,
          scope: saved,
          artists: [{ id: 'kaykit', label: 'KayKit', packs: 1, assets: 1 }, kenney],
          packs: [castle],
        }),
  );
  open();
  await screen.findByRole('button', { name: 'Kenney, 1 pack' });
  expect(
    screen.getAllByRole('listitem').map((item) => item.querySelector('button')?.getAttribute('aria-label')),
  ).toEqual([
    'Kenney, 1 pack',
    'Castle Kit, Kenney, included',
    'walls, Castle Kit, excluded',
    'KayKit, 1 pack',
    'left-the-catalogue, included',
  ]);
  press('walls, Castle Kit, excluded');
  press('left-the-catalogue, included');
  press('left-the-catalogue, excluded');
  // Cleared, and still there to change one's mind until the sheet closes.
  expect(button('left-the-catalogue')).toBeInTheDocument();
  press('Save');
  await closed();
  expect(server.writes()).toEqual([{ scope: { ...none, include: { ...empty, packs: ['castle-kit'] } } }]);
});

it.each<[string, () => void]>([
  ['the check', () => press('Save')],
  ['Escape', () => fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })],
  ['a tap beside the sheet', () => fireEvent.click(screen.getByRole('dialog').parentElement!)],
])('closes with %s, and sends nothing when nothing changed', async (_, leave) => {
  const server = answer(() => Response.json(small));
  open();
  await screen.findByRole('button', { name: 'Kenney, 1 pack' });
  leave();
  await closed();
  expect(server.writes()).toEqual([]);
});

it('keeps the choice when saving fails, and takes no other choice while it saves', async () => {
  const answers: ((response: Response) => void)[] = [];
  const server = answer((init) =>
    init?.method === 'PUT' ? new Promise((resolve) => answers.push(resolve)) : Response.json(small),
  );
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'Kenney, 1 pack' }));
  press('Save');
  await waitFor(() => expect(answers).toHaveLength(1));
  press('Kenney, 1 pack, included');
  press('Save');
  await act(async () => answers[0]!(Response.json({ error: 'offline' }, { status: 503 })));
  expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t save the asset scope');
  expect(button('Kenney, 1 pack, included')).toBeInTheDocument();
  press('Save');
  await waitFor(() => expect(answers).toHaveLength(2));
  await act(async () => answers[1]!(Response.json({ scope: server.writes()[1].scope })));
  await closed();
  expect(server.writes().map(({ scope }) => scope.include.artists)).toEqual([['kenney'], ['kenney']]);
});

it('retries an unavailable scope and opens the empty scope for editing', async () => {
  let reads = 0;
  answer(() => (reads++ ? Response.json(small) : Response.json({ error: 'catalog_unavailable' }, { status: 503 })));
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Kenney, 1 pack' }));
  expect(button('Save')).toBeEnabled();
});

it('hides the scope when a refresh reports revoked access', async () => {
  let reads = 0;
  answer(() => (reads++ ? Response.json({ error: 'forbidden' }, { status: 403 }) : Response.json(small)));
  const client = open();
  await screen.findByRole('button', { name: 'Kenney, 1 pack' });
  await client.invalidateQueries({ queryKey: ['asset-scope', 'game'] });
  expect(await screen.findByRole('alert')).toHaveTextContent('You do not have access');
  expect(screen.queryByRole('button', { name: 'Kenney, 1 pack' })).toBeNull();
  expect(button('Save')).toBeDisabled();
});

it('tells a read-only visitor without fetching the scope', async () => {
  const server = answer(() => Response.json(small));
  open({ readOnly: true });
  expect(screen.getByRole('alert')).toHaveTextContent('You do not have access');
  expect(button('Save')).toBeDisabled();
  expect(server.reads()).toEqual([]);
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
  expect(await screen.findByText('Game')).toBeInTheDocument();
});

it('offers an access retry when the game is unavailable', () => {
  const retryAccess = vi.fn();
  answer(() => Response.json(small));
  open({ readOnly: true, accessUnavailable: true, retryAccess });
  expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t load the asset scope');
  press('Try again');
  expect(retryAccess).toHaveBeenCalledOnce();
});
