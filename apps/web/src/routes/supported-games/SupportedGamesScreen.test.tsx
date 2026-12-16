import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { SupportedGame } from '@ogm/contracts/browser';
import { SupportedGamesScreen } from './SupportedGamesScreen';
import { supportedGame } from './test-fixtures';

vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'u1' }, session: { id: 's1' } } }),
}));

const games: SupportedGame[] = [
  supportedGame,
  {
    ...supportedGame,
    id: 'another-game',
    title: 'Another game',
    description: 'A second integration.',
    releases: [supportedGame.releases[0]!],
  },
];

function mount(options: { initialEntry?: string; cachedGames?: SupportedGame[] } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  if (options.cachedGames) {
    client.setQueryData(['supported-games', 'u1', 's1'], { schemaVersion: 1, games: options.cachedGames });
  }
  const router = createMemoryRouter(
    [
      { path: '/all/supported-games', element: <SupportedGamesScreen /> },
      { path: '/all', element: <p>Installed games</p> },
    ],
    { initialEntries: [options.initialEntry ?? '/all/supported-games'] },
  );
  const view = render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { ...view, client, router };
}

afterEach(() => {
  cleanup();
  onlineManager.setOnline(true);
  vi.unstubAllGlobals();
});

describe('supported games discovery', () => {
  it('shows an honest empty catalog separately from installed games', async () => {
    const fetchMock = vi.fn(async () => Response.json({ schemaVersion: 1, games: [] }));
    vi.stubGlobal('fetch', fetchMock);
    mount();

    expect(await screen.findByText('No supported games yet')).toBeVisible();
    expect(screen.queryByText('Example game')).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/supported-games',
      expect.objectContaining({ credentials: 'include' }),
    );
    fireEvent.click(screen.getAllByRole('button', { name: 'Back to Games' })[0]!);
    expect(screen.getByText('Installed games')).toBeVisible();
  });

  it('offers a working retry after a catalog request fails', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('', { status: 503 }))
      .mockResolvedValueOnce(Response.json({ schemaVersion: 1, games: [] }));
    vi.stubGlobal('fetch', fetchMock);
    mount();

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load supported games');
    fireEvent.click(screen.getByRole('button', { name: 'Report a problem' }));
    const report = screen.getByRole('textbox', { name: 'What went wrong?' });
    fireEvent.change(report, { target: { value: 'The catalog did not load' } });
    fireEvent.keyDown(screen.getByRole('button', { name: 'Close' }), { key: 'Escape' });
    expect(screen.queryByRole('textbox', { name: 'What went wrong?' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Report a problem' }));
    expect(screen.getByRole('textbox', { name: 'What went wrong?' })).toHaveValue('The catalog did not load');
    fireEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByText('No supported games yet')).toBeVisible();
    expect(screen.getByRole('textbox', { name: 'What went wrong?' })).toHaveValue('The catalog did not load');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('shows loading and rejects a malformed catalog instead of claiming it is empty', async () => {
    let finish!: (response: Response) => void;
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((resolve) => (finish = resolve))),
    );
    mount();

    expect(screen.getByRole('status')).toHaveTextContent('Loading supported games');
    finish(Response.json({ schemaVersion: 1, games: [{ title: 'Broken' }] }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load supported games');
    expect(screen.queryByText('No supported games yet')).not.toBeInTheDocument();
  });

  it('searches the real entries and clears a no-results search', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ schemaVersion: 1, games })),
    );
    mount();

    expect(await screen.findByRole('button', { name: /example game/i })).toBeVisible();
    const search = screen.getByRole('searchbox', { name: 'Search supported games' });
    fireEvent.change(search, { target: { value: ' ANOTHER ' } });
    expect(screen.queryByRole('button', { name: /example game/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /another game/i })).toBeVisible();
    fireEvent.change(search, { target: { value: 'moon' } });
    expect(screen.getByText(/No games match/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(search).toHaveFocus();
    expect(screen.getByRole('button', { name: /example game/i })).toBeVisible();
  });
});

describe('supported game selection', () => {
  it('shows the selected release facts and returns to the filtered list', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ schemaVersion: 1, games })),
    );
    mount();

    fireEvent.change(await screen.findByRole('searchbox', { name: 'Search supported games' }), {
      target: { value: 'example' },
    });
    fireEvent.click(screen.getByRole('button', { name: /example game/i }));
    expect(screen.getByText('No multiplayer')).toBeVisible();
    expect(screen.getByText('Game code: MIT')).toBeVisible();
    expect(screen.getByText(/@gm\/sdk\/shim-example/)).toBeVisible();
    expect(screen.getByText('Keyboard, Gamepad')).toBeVisible();
    expect(screen.getByRole('link', { name: /verification/i })).toHaveAttribute(
      'href',
      'https://example.test/evidence',
    );
    fireEvent.change(screen.getByRole('combobox', { name: 'Supported release' }), { target: { value: '0.9.0' } });
    expect(screen.getByText('Local only')).toBeVisible();
    expect(screen.queryByText('Keyboard, Gamepad')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back to supported games' }));
    expect(screen.getByRole('searchbox', { name: 'Search supported games' })).toHaveValue('example');
    expect(screen.getByRole('button', { name: /example game/i })).toHaveFocus();
    expect(screen.queryByRole('button', { name: /another game/i })).not.toBeInTheDocument();
  });

  it('restores the filtered list when browser Back leaves a detail', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ schemaVersion: 1, games })),
    );
    const { router } = mount();
    fireEvent.change(await screen.findByRole('searchbox', { name: 'Search supported games' }), {
      target: { value: 'example' },
    });
    fireEvent.click(screen.getByRole('button', { name: /example game/i }));
    expect(screen.getByText('No multiplayer')).toBeVisible();
    await act(async () => {
      await router.navigate(-1);
    });
    expect(screen.getByRole('searchbox', { name: 'Search supported games' })).toHaveValue('example');
    expect(screen.getByRole('button', { name: /example game/i })).toHaveFocus();
    await act(async () => {
      await router.navigate(1);
    });
    expect(screen.getByText('No multiplayer')).toBeVisible();
    await act(async () => {
      await router.navigate(-1);
    });
    expect(screen.getByRole('button', { name: /example game/i })).toHaveFocus();
  });

  it('waits for text composition to finish before filtering', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ schemaVersion: 1, games })),
    );
    mount();
    const search = await screen.findByRole('searchbox', { name: 'Search supported games' });
    fireEvent.compositionStart(search);
    fireEvent.change(search, { target: { value: 'another' } });
    expect(screen.getByRole('button', { name: /example game/i })).toBeVisible();
    fireEvent.compositionEnd(search, { data: 'another' });
    expect(screen.queryByRole('button', { name: /example game/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /another game/i })).toBeVisible();
  });
});

describe('supported game catalog refresh', () => {
  it('does not start another retry while one is in flight', async () => {
    let finish!: (response: Response) => void;
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ schemaVersion: 1, games }))
      .mockResolvedValueOnce(new Response('', { status: 503 }))
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            finish = resolve;
          }),
      );
    vi.stubGlobal('fetch', fetchMock);
    const { client } = mount();
    expect(await screen.findByRole('button', { name: /example game/i })).toBeVisible();
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['supported-games'] });
    });
    expect(await screen.findByRole('alert')).toBeVisible();
    const retry = screen.getByRole('button', { name: 'Try again' });
    fireEvent.click(retry);
    await waitFor(() => expect(retry).toBeDisabled());
    fireEvent.click(retry);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    finish(Response.json({ schemaVersion: 1, games: [] }));
    expect(await screen.findByText('No supported games yet')).toBeVisible();
  });

  it('keeps the selected release visible during a failed refresh and retry', async () => {
    let unavailable = false;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => (unavailable ? new Response('', { status: 503 }) : Response.json({ schemaVersion: 1, games }))),
    );
    const { client } = mount();
    fireEvent.click(await screen.findByRole('button', { name: /example game/i }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Supported release' }), { target: { value: '0.9.0' } });
    unavailable = true;
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['supported-games'] });
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not refresh supported games');
    expect(screen.getByRole('combobox', { name: 'Supported release' })).toHaveValue('0.9.0');
    expect(screen.getByText('Local only')).toBeVisible();
    unavailable = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    expect(screen.getByRole('combobox', { name: 'Supported release' })).toHaveValue('0.9.0');
  });

  it('replaces a removed release with the first remaining release', async () => {
    let catalogGames = games;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ schemaVersion: 1, games: catalogGames })),
    );
    const { client } = mount();
    fireEvent.click(await screen.findByRole('button', { name: /example game/i }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Supported release' }), { target: { value: '0.9.0' } });
    catalogGames = [{ ...supportedGame, releases: [supportedGame.releases[0]!] }];
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['supported-games'] });
    });
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Supported release' })).toHaveValue('1.0.0'));
    catalogGames = games;
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['supported-games'] });
    });
    expect(screen.getByRole('combobox', { name: 'Supported release' })).toHaveValue('1.0.0');
  });
});

describe('supported game access updates', () => {
  it('keeps a denied catalog hidden through failed retries until authorization succeeds', async () => {
    let responseStatus = 200;
    const fetchMock = vi.fn(async () =>
      responseStatus === 200
        ? Response.json({ schemaVersion: 1, games })
        : new Response('', { status: responseStatus }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const { client } = mount();
    fireEvent.click(await screen.findByRole('button', { name: /example game/i }));
    responseStatus = 401;
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['supported-games'] });
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load supported games');
    expect(screen.queryByText('No multiplayer')).not.toBeInTheDocument();
    responseStatus = 503;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Could not load supported games'));
    expect(screen.queryByText('No multiplayer')).not.toBeInTheDocument();
    responseStatus = 200;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No multiplayer')).toBeVisible();
    responseStatus = 403;
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['supported-games'] });
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load supported games');
    fireEvent.click(screen.getByRole('button', { name: 'Back to Games' }));
    expect(screen.getByText('Installed games')).toBeVisible();
  });

  it('stays on the list if a removed game is later re-added', async () => {
    let catalogGames = games;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ schemaVersion: 1, games: catalogGames })),
    );
    const { client } = mount();
    fireEvent.click(await screen.findByRole('button', { name: /example game/i }));
    catalogGames = [];
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['supported-games'] });
    });
    expect(await screen.findByText('No supported games yet')).toBeVisible();
    catalogGames = games;
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['supported-games'] });
    });
    expect(await screen.findByRole('button', { name: /example game/i })).toBeVisible();
    expect(screen.queryByText('No multiplayer')).not.toBeInTheDocument();
  });
});

describe('supported game refresh timing', () => {
  it('retains a game link while its catalog refresh is paused offline', async () => {
    let finish!: (response: Response) => void;
    const fetchMock = vi.fn(() => new Promise<Response>((resolve) => (finish = resolve)));
    vi.stubGlobal('fetch', fetchMock);
    onlineManager.setOnline(false);
    const { router } = mount({ initialEntry: '/all/supported-games?game=example-game', cachedGames: [] });
    expect(router.state.location.search).toBe('?game=example-game');
    await act(async () => {
      onlineManager.setOnline(true);
    });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    finish(Response.json({ schemaVersion: 1, games }));
    expect(await screen.findByText('No multiplayer')).toBeVisible();
  });

  it('keeps a new game link while a cached catalog refreshes', async () => {
    let finish!: (response: Response) => void;
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((resolve) => (finish = resolve))),
    );
    const { router } = mount({ initialEntry: '/all/supported-games?game=example-game', cachedGames: [] });
    expect(router.state.location.search).toBe('?game=example-game');
    finish(Response.json({ schemaVersion: 1, games }));
    expect(await screen.findByText('No multiplayer')).toBeVisible();
  });

  it('resumes filtering if the search disappears during text composition', async () => {
    let responseStatus = 200;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        responseStatus === 200
          ? Response.json({ schemaVersion: 1, games })
          : new Response('', { status: responseStatus }),
      ),
    );
    const { client } = mount();
    const search = await screen.findByRole('searchbox', { name: 'Search supported games' });
    fireEvent.compositionStart(search);
    fireEvent.change(search, { target: { value: 'a' } });
    responseStatus = 401;
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['supported-games'] });
    });
    expect(await screen.findByRole('alert')).toBeVisible();
    responseStatus = 200;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    const restored = await screen.findByRole('searchbox', { name: 'Search supported games' });
    fireEvent.change(restored, { target: { value: 'another' } });
    expect(screen.queryByRole('button', { name: /example game/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /another game/i })).toBeVisible();
  });
});
