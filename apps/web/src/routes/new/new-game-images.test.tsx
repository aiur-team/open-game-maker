import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { PropsWithChildren } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import { newGameLogoLook, useNewGameImages } from './new-game-images';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// Kevin, 2026-12-20: "The prompt carries everything chosen so far: genre, style, look, vibe, title, description, sound
// mood where it helps, and pictures of the chosen catalogue assets." The API decides which pictures may go.
it('sends every choice so far with each image request, and the picked assets by id and name', () => {
  const look = newGameLogoLook(
    {
      genre: { picks: [], other: 'Harbour puzzle' },
      vibe: { picks: [], other: 'Cozy' },
      family: { picks: ['kenney-colormap'], other: 'chunky' },
      world: { picks: [], other: 'Lantern harbour' },
      players: { picks: ['multi'] },
      sound: { picks: [], other: 'Calm acoustic' },
    },
    [{ id: 't1:boats/rowboat', name: 'Rowboat', pack: 'Boats' }],
  );
  expect(look).toEqual({
    lookId: 'kenney-colormap',
    vibe: 'chunky, Cozy',
    context: {
      genre: 'Harbour puzzle',
      world: 'Lantern harbour',
      players: 'Multiplayer',
      sound: 'Calm acoustic',
      assets: [{ id: 't1:boats/rowboat', name: 'Rowboat' }],
    },
  });
  expect(newGameLogoLook({}, []).context).toEqual({ assets: [] });
});

// Kevin, 2026-12-20: "On Background, the current logo sits on top automatically" and the saved thumbnail "keeps
// background and logo as separate layers": a background is drawn for the logo on screen and saved only on Next.
it('draws the background for the logo on screen and saves it only when Next is pressed on its tab', async () => {
  const requests: Record<string, unknown>[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_input: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      requests.push(body);
      const id = body.kind === 'background' ? 'bg' : 'logo';
      return Response.json({
        id,
        status: 'ready',
        options: [{ index: 0, url: `/logos/${id}/0.png`, meta: { aiGenerated: true, source: 'test' } }],
      });
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const look = newGameLogoLook({ genre: { picks: ['rpg'], other: 'Harbour puzzle' } }, []);
  const { result } = renderHook(() => useNewGameImages(true, 'Lantern Bay', look), {
    wrapper: ({ children }: PropsWithChildren) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });

  await act(() => result.current.send('A lantern.'));
  await waitFor(() => expect(result.current.selected?.requestId).toBe('logo'));
  expect(requests[0]).toMatchObject({ context: { genre: 'RPG, Harbour puzzle' } });
  act(() => result.current.confirm('next'));
  await act(() => result.current.background.send('A harbour at dusk.'));
  await waitFor(() => expect(result.current.background.selected?.requestId).toBe('bg'));
  expect(requests[1]).toMatchObject({
    kind: 'background',
    messages: ['A harbour at dusk.'],
    logo: { requestId: 'logo', index: 0 },
    context: { genre: 'RPG, Harbour puzzle' },
  });

  act(() => result.current.background.confirm('skip'));
  await expect(result.current.finishSelection('Lantern Bay')).resolves.toEqual({ requestId: 'logo', index: 0 });
  act(() => result.current.background.confirm('next'));
  await expect(result.current.finishSelection('Lantern Bay')).resolves.toEqual({
    requestId: 'logo',
    index: 0,
    background: 'bg',
  });
});
