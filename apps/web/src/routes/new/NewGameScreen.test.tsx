import { ScopeChoices } from '@ogm/contracts/browser';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router';

import { NewGameScreen } from './NewGameScreen';
import { ICONS } from '../../icons';
import { authClient } from '../../lib/api/auth';

// This screen test does not exercise authentication; ScopeChat otherwise mounts the real session atom.
vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: null, isPending: false }) }));

const catalog = [
  {
    id: 'isometric-2d',
    label: 'Isometric 2D',
    dimension: '2d',
    fidelity: 'pixel art',
    views: ['iso', 'follow'],
    creationChoice: true,
    coverage: { characters: true, environment: true, props: true, ui: false, sfx: false, music: false },
    packs: [],
    sets: [
      {
        id: 'smallscaleint',
        label: 'SmallScaleInt',
        pickerFamilies: ['pixel-art'],
        vendors: ['smallscaleint'],
        traits: { perspective: 'isometric 2:1', judgment: 'one set' },
        packs: [
          {
            id: 'smallscaleint-knight',
            name: 'Knight',
            thumbnailId: `sha256:${'a'.repeat(64)}`,
            aiGenerated: false,
            compatibleWith: [],
            cameras: ['isometric'],
            settings: ['forest'],
          },
        ],
      },
    ],
  },
];

let catalogResponse: unknown[] = catalog;

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockImplementation((input: RequestInfo | URL) => {
      if (String(input).endsWith('/api/catalog/browser')) return Promise.resolve(Response.json(browserPage()));
      if (String(input).endsWith('/api/catalog/audio-styles')) {
        return Promise.resolve(
          new Response(JSON.stringify({ families: [] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        );
      }
      if (String(input).includes('/api/catalog/usage?')) return Promise.resolve(Response.json({ count: 0 }));
      if (String(input).endsWith('/api/catalog/packs')) return Promise.resolve(Response.json({ packs: [] }));
      if (String(input).includes('/api/catalog/assets?'))
        return Promise.resolve(
          Response.json({ assets: [], facets: { pack: { 'smallscaleint-knight': 1 } }, nextCursor: null }),
        );
      return Promise.resolve(
        new Response(JSON.stringify(catalogResponse), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    }),
  );
});

afterEach(() => {
  catalogResponse = catalog;
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(window.navigator, 'vibrate');
});

function renderScreen(entry = '/new?step=genre') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/new" element={<NewGameScreen />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const browserPage = (page = {}) => ({ assets: [], categories: [], packs: {}, trail: [], nextCursor: null, ...page });

function button(label: string): HTMLButtonElement {
  return screen.getByRole<HTMLButtonElement>('button', { name: label });
}

const skipLogoThenBackgroundTab = () => ['Logo', 'Background'].forEach(() => fireEvent.click(button('Skip')));
describe('NewGameScreen', () => {
  it('unsubscribes from the real session atom', () => {
    const atom = authClient.$store.atoms.session;
    const unsubscribe = atom.listen(() => {});
    expect((atom as unknown as { active?: boolean }).active).toBe(true);
    unsubscribe();
  });

  it('releases the session atom between tests', () => {
    expect((authClient.$store.atoms.session as unknown as { active?: boolean }).active).toBeFalsy();
  });

  it('uses the prototype three-part wizard header without extra navigation copy', () => {
    const { container } = renderScreen();

    expect(container.querySelector('.new-game-head > .new-head-back')).toContainElement(
      screen.getByRole('button', { name: 'Back' }),
    );
    expect(button('Back')).toHaveClass('ogm-glass-orb');
    expect(button('Skip')).toHaveClass('ogm-glass-button', 'ogm-tone-glass');
    expect(button('Next')).toHaveClass('ogm-glass-button', 'ogm-tone-info');
    expect(button('Next')).toHaveTextContent(/^$/);
    expect(container.querySelector('.new-game-head > h1')).toHaveTextContent('Genre');
    expect(container.querySelector('.new-game-head > .new-dots')).toHaveAttribute('aria-label', 'Step 1 of 11');
    expect(screen.queryByText(/Create your game|Game setup|Choose a template/)).toBeNull();

    fireEvent.click(button('Adventure'));
    fireEvent.click(button('Skip'));
    expect(screen.getByRole('heading', { name: 'Vibe' })).toBeVisible();
    fireEvent.click(button('Back'));
    expect(button('Adventure')).toHaveAttribute('aria-pressed', 'false');
  });

  it('uses the shared blue Glass options for genre choices', () => {
    renderScreen();
    expect(button('Shooter')).toHaveClass('ogm-glass-option', 'ogm-tone-info');
    expect(button('Adventure')).toHaveClass('ogm-glass-option', 'ogm-tone-info');
    expect(button('Shooter').querySelector('svg')).toHaveAttribute('viewBox', '0 0 256 256');
    expect(button('Shooter').querySelectorAll('circle')).toHaveLength(2);
  });

  it('starts each wizard step at the top while keeping earlier picks', () => {
    const { container } = renderScreen();
    const body = () => container.querySelector<HTMLElement>('.new-game-body')!;

    fireEvent.click(button('Adventure'));
    body().scrollTop = 120;
    fireEvent.click(button('Next'));
    expect(screen.getByRole('heading', { name: 'Vibe' })).toBeVisible();
    expect(body().scrollTop).toBe(0);

    fireEvent.click(button('Back'));
    expect(button('Adventure')).toHaveAttribute('aria-pressed', 'true');
  });

  it('renders the shared pencil for the RPG genre', () => {
    renderScreen();

    const pencil = new DOMParser().parseFromString(ICONS.edit!, 'text/html').querySelector('svg')!.outerHTML;
    expect(button('RPG').querySelector('.ogm-option-icon svg')?.outerHTML).toBe(pencil);
  });

  it('reports an unavailable shared asset catalogue and retries it', async () => {
    let attempts = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/catalog/browser')) {
          attempts += 1;
          return Promise.resolve(
            attempts === 1
              ? new Response('', { status: 503 })
              : Response.json(
                  browserPage({
                    categories: [{ id: 'smallscaleint', label: 'SmallScaleInt', count: 1, packs: 1, samples: [] }],
                  }),
                ),
          );
        }
        if (url.endsWith('/api/catalog/packs')) return Promise.resolve(Response.json({ packs: [] }));
        return Promise.resolve(Response.json(catalog));
      }),
    );
    renderScreen('/new?step=adjust');
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load the catalogue.');
    expect(screen.getByRole('button', { name: 'Retry' })).toHaveClass('ogm-glass-button');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('button', { name: 'SmallScaleInt, 1 assets' })).toBeVisible();
  });

  it('shows the three genre slots above Next and disables unpicked options at capacity', () => {
    renderScreen();

    const capacity = screen.getByRole('img', { name: '0 of 3 picked' });
    const footer = button('Next').closest('footer');
    expect(footer).toContainElement(capacity);
    expect(capacity.querySelectorAll('.filled')).toHaveLength(0);
    expect(footer).toContainElement(screen.getByText('Pick up to 3'));
    expect(screen.queryByText('What kind of game is it?')).toBeNull();

    for (const name of ['Shooter', 'Adventure']) fireEvent.click(button(name));
    expect(capacity).toHaveAccessibleName('2 of 3 picked');
    expect(capacity.querySelectorAll('.filled')).toHaveLength(2);

    fireEvent.click(button('Adventure'));
    expect(capacity).toHaveAccessibleName('1 of 3 picked');
    expect(capacity.querySelectorAll('.filled')).toHaveLength(1);

    for (const name of ['Adventure', 'RPG']) fireEvent.click(button(name));
    expect(capacity).toHaveAccessibleName('3 of 3 picked');
    expect(capacity.querySelectorAll('.filled')).toHaveLength(3);
    expect(button('Sports')).toBeDisabled();
    expect(button('Other')).toBeDisabled();
    fireEvent.click(button('Sports'));
    expect(button('Sports')).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(button('RPG'));
    expect(button('Sports')).toBeEnabled();
    expect(button('Other')).toBeEnabled();
    fireEvent.click(button('Sports'));
    expect(button('Sports')).toHaveAttribute('aria-pressed', 'true');
  });

  it('locks a pending custom genre when the third tile is picked', () => {
    renderScreen();

    fireEvent.click(button('Shooter'));
    fireEvent.click(button('Adventure'));
    fireEvent.click(button('Other'));
    fireEvent.click(button('Type it'));
    fireEvent.change(screen.getByRole('textbox', { name: 'Your own genre' }), { target: { value: 'Delivery' } });
    fireEvent.click(button('RPG'));

    expect(screen.queryByRole('button', { name: 'Add' })).toBeNull();
    expect(button('Other')).toBeDisabled();
  });

  it('flips Other into a typed value', () => {
    renderScreen();

    fireEvent.click(button('Other'));
    fireEvent.click(screen.getByRole('button', { name: 'Type it' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Your own genre' }), { target: { value: 'Delivery' } });
    fireEvent.click(button('Add'));
    expect(screen.getByText('“Delivery”')).toBeVisible();
  }, 20_000);

  it('selects from a catalog family detail and proceeds through the prototype steps', async () => {
    renderScreen();

    fireEvent.click(button('Platformer'));
    fireEvent.click(button('Next'));
    fireEvent.click(button('Skip'));

    const family = await screen.findByRole('button', { name: 'Isometric' }, { timeout: 5000 });
    expect(screen.queryByText('SmallScaleInt')).not.toBeInTheDocument();
    fireEvent.click(family);
    expect(screen.getByRole('img', { name: 'SmallScaleInt preview' })).toHaveAttribute(
      'src',
      `/blobs/sha256/${'a'.repeat(64)}`,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Select SmallScaleInt' }));
    fireEvent.click(button('Next'));
    expect(screen.getByRole('heading', { name: 'World' })).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Camera' })).not.toBeInTheDocument();
    fireEvent.click(button('Forest'));
    expect(button('Forest')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(button('Next'));
    fireEvent.click(button('Solo'));
    fireEvent.click(button('Next'));

    expect(await screen.findByRole('heading', { name: 'Assets' })).toBeVisible();
    fireEvent.click(button('Skip'));
    expect(await screen.findByRole('heading', { name: 'Start with' })).toBeVisible();
    await waitFor(() => expect(button('Next')).toBeEnabled());
    fireEvent.click(button('Next'));
    expect(await screen.findByRole('heading', { name: 'Fonts' })).toBeVisible();
    fireEvent.click(button('Skip'));
    expect(await screen.findByRole('heading', { name: 'Sound' })).toBeVisible();
    fireEvent.click(button('Skip'));
    expect(screen.getByRole('heading', { name: 'Logo' })).toBeVisible();
    skipLogoThenBackgroundTab();
    expect(await screen.findByRole('heading', { name: 'Talk it through' })).toBeVisible();
  });

  it('limits World to three answers and lets Players replace a choice', () => {
    renderScreen('/new?step=world');
    for (const name of ['Castle', 'Space', 'Ocean']) fireEvent.click(button(name));
    expect(screen.getByRole('img', { name: '3 of 3 picked' })).toBeVisible();
    expect(button('Forest')).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(button('Forest'));
    expect(button('Forest')).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(button('Ocean'));
    fireEvent.click(button('Forest'));
    expect(button('Forest')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(button('Next'));

    expect(screen.getByRole('img', { name: 'Step 5 of 11' })).toBeVisible();
    fireEvent.click(button('Solo'));
    fireEvent.click(button('Multiplayer'));
    expect(button('Solo')).toHaveAttribute('aria-pressed', 'false');
    expect(button('Multiplayer')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(button('Other'));
    fireEvent.click(button('Type it'));
    fireEvent.change(screen.getByRole('textbox', { name: 'Your own players' }), { target: { value: 'Hot seat' } });
    fireEvent.click(button('Add'));
    expect(button('Multiplayer')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText('“Hot seat”')).toBeVisible();
  });

  it('keeps the World limit when saving and editing a custom choice', () => {
    renderScreen('/new?step=world');
    fireEvent.click(button('Other'));
    fireEvent.click(button('Type it'));
    const field = () => screen.getByRole('textbox', { name: 'Your own world' });
    fireEvent.change(field(), { target: { value: 'Cloud city' } });
    for (const name of ['Castle', 'Space', 'Ocean']) fireEvent.click(button(name));
    fireEvent.click(button('Add'));
    expect(screen.getByRole('img', { name: '3 of 3 picked' })).toBeVisible();
    expect(field()).toHaveValue('Cloud city');

    fireEvent.click(button('Ocean'));
    fireEvent.click(button('Add'));
    expect(screen.getByText('“Cloud city”')).toBeVisible();

    fireEvent.click(button('Edit'));
    expect(field()).toHaveValue('Cloud city');
    fireEvent.change(field(), { target: { value: 'Moon base' } });
    fireEvent.click(button('Add'));
    expect(screen.getByText('“Moon base”')).toBeVisible();
    expect(screen.getByRole('img', { name: '3 of 3 picked' })).toBeVisible();
  });

  it('keeps custom answers within the combined draft request limit', async () => {
    const originalFetch = vi.mocked(fetch).getMockImplementation()!;
    let draftChoices: unknown;
    vi.mocked(fetch).mockImplementation((input, options) => {
      if (String(input).endsWith('/api/v1/game-drafts')) {
        draftChoices = JSON.parse(String(options?.body)).choices;
        if (!ScopeChoices.safeParse(draftChoices).success) {
          return Promise.resolve(Response.json({ error: 'invalid_request' }, { status: 400 }));
        }
        return Promise.resolve(Response.json({ draftId: 'd_1', jobId: 'draft:d_1' }, { status: 201 }));
      }
      return originalFetch(input, options);
    });
    const vibe = 'v'.repeat(1100);
    const world = 'w'.repeat(1100);
    renderScreen('/new?step=vibe');

    const saveCustom = (field: string, value: string) => {
      fireEvent.click(button('Other'));
      fireEvent.click(button('Type it'));
      fireEvent.change(screen.getByRole('textbox', { name: field }), { target: { value } });
      fireEvent.click(button('Add'));
    };
    saveCustom('Your own vibe', vibe);
    fireEvent.click(button('Next'));
    fireEvent.click(button('Skip')); // Look
    saveCustom('Your own world', world);
    fireEvent.click(button('Next'));
    fireEvent.click(button('Next')); // Players
    await screen.findByRole('heading', { name: 'Assets', level: 1 });
    fireEvent.click(button('Skip')); // Assets
    await screen.findByRole('heading', { name: 'Start with' });
    await waitFor(() => expect(button('Next')).toBeEnabled());
    fireEvent.click(button('Next')); // Summary
    await screen.findByRole('heading', { name: 'Fonts' });
    fireEvent.click(button('Next')); // Fonts
    await screen.findByRole('heading', { name: 'Sound' });
    fireEvent.click(button('Skip')); // Sound
    await screen.findByRole('heading', { name: 'Logo' });
    skipLogoThenBackgroundTab();

    await waitFor(() => expect(draftChoices).toBeDefined());
    const parsed = ScopeChoices.safeParse(draftChoices);
    expect(parsed.success).toBe(true);
    expect(parsed.data?.other).toHaveLength(2000);
    expect(parsed.data?.other?.startsWith(`vibe: ${vibe}\nworld: w`)).toBe(true);
  });

  it('leads the Art step with tabletop styles once Tabletop is the genre', async () => {
    const tabletop = {
      ...catalog[0]!,
      id: 'chunky-low-poly',
      label: 'Chunky low poly',
      sets: [],
      packs: [
        {
          id: 'dice',
          name: 'Dice',
          thumbnailId: `sha256:${'b'.repeat(64)}`,
          aiGenerated: false,
          tags: ['use:tabletop'],
        },
      ],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((input: RequestInfo | URL) =>
        Promise.resolve(
          new Response(
            JSON.stringify(
              String(input).endsWith('/audio-styles')
                ? { families: [] }
                : String(input).includes('/usage?')
                  ? { count: 0 }
                  : [...catalog, tabletop],
            ),
            {
              status: 200,
              headers: { 'content-type': 'application/json' },
            },
          ),
        ),
      ),
    );
    const styleOrder = () =>
      [...document.querySelectorAll('[data-style-family]')].map((tile) => tile.getAttribute('data-style-family'));
    renderScreen();

    fireEvent.click(button('Skip'));
    fireEvent.click(button('Skip'));
    await screen.findByRole('button', { name: 'Chunky low poly' }, { timeout: 10_000 });
    expect(styleOrder()).toEqual(['isometric-2d', 'chunky-low-poly']);
    expect(screen.queryByRole('img', { name: 'Suggested for Tabletop' })).toBeNull();

    fireEvent.click(button('Back'));
    fireEvent.click(button('Back'));
    fireEvent.click(button('Tabletop'));
    fireEvent.click(button('Next'));
    fireEvent.click(button('Skip'));
    const badge = await screen.findByRole('img', { name: 'Suggested for Tabletop' }, { timeout: 10_000 });
    expect(badge.closest('[data-style-family]')).toHaveAttribute('data-style-family', 'chunky-low-poly');
    expect(styleOrder()).toEqual(['chunky-low-poly', 'isometric-2d']);
    expect(screen.getAllByRole('img', { name: 'Suggested for Tabletop' })).toHaveLength(1);
  });

  it('replaces an Other style with the selected catalog set', async () => {
    renderScreen('/new?step=family');

    fireEvent.click(await screen.findByRole('button', { name: 'Other' }));
    fireEvent.click(screen.getByRole('button', { name: 'Type it' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Your own style' }), { target: { value: 'Clay' } });
    fireEvent.click(button('Add'));
    expect(screen.getByText('“Clay”')).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Isometric' }));
    fireEvent.click(screen.getByRole('button', { name: 'Select SmallScaleInt' }));
    expect(screen.queryByText('“Clay”')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Isometric' }));
    expect(screen.getByRole('button', { name: 'Select SmallScaleInt' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('keeps the Look card used to select an aliased set across wizard steps', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('min-width: 1024px'),
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    catalogResponse = [...catalog, { ...catalog[0], id: 'pixel-art', label: 'Pixel art', sets: [] }];
    renderScreen('/new?step=family');

    fireEvent.click(await screen.findByRole('button', { name: 'Pixel art' }));
    fireEvent.click(button('SmallScaleInt'));
    fireEvent.click(button('Select SmallScaleInt'));
    expect(button('Pixel art')).toHaveAttribute('aria-pressed', 'true');
    expect(button('Isometric')).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(button('Next')); // Look
    fireEvent.click(button('Back')); // World
    expect(button('Pixel art')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(button('Next')); // Look
    fireEvent.click(button('Next')); // World
    fireEvent.click(button('Next')); // Players
    expect(await screen.findByRole('heading', { name: 'Assets' })).toBeVisible();
    expect(screen.getByRole('img', { name: 'Step 6 of 11' })).toBeVisible();
    fireEvent.click(button('Skip')); // Assets
    await waitFor(() => expect(button('Next')).toBeEnabled());
    fireEvent.click(button('Next')); // Summary
    fireEvent.click(button('Next')); // Fonts
    fireEvent.click(button('Skip')); // Sound
    await screen.findByRole('heading', { name: 'Logo' });
    skipLogoThenBackgroundTab();

    const picks = await screen.findByRole('group', { name: 'Your picks' });
    expect(within(picks).getByText('Pixel art')).toBeVisible();
    expect(picks).not.toHaveTextContent('Isometric');
    const [draftRequest] = await waitFor(() => {
      const requests = vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith('/api/v1/game-drafts'));
      expect(requests).not.toHaveLength(0);
      return requests;
    });
    expect(JSON.parse(String(draftRequest?.[1]?.body)).choices).toMatchObject({
      family: 'smallscaleint',
      pov: 'isometric',
    });
  });

  it('keeps the games API untouched while the creator talks through scope', async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      'EventSource',
      class {
        addEventListener() {}
        close() {}
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((input: RequestInfo | URL) => {
        const path = String(input);
        calls.push(path);
        const body = path.endsWith('/api/v1/game-drafts')
          ? { draftId: 'd_1', jobId: 'draft:d_1', status: 'open' }
          : path.endsWith('/api/v1/game-drafts/d_1')
            ? {
                sessionId: 'd_1',
                chatJobId: 'draft:d_1',
                status: 'agreed',
                scope: {
                  session_id: 'd_1',
                  revision: 1,
                  title: 'Fox island',
                  summary: 'A small island game.',
                  scope: { included: ['island'], excluded: [] },
                  tickets: [{ key: 'game', skills: [], dependsOn: [], acceptanceCriteria: ['Can play.'] }],
                  complexity: 1,
                  open_questions: [],
                  ideas: [],
                },
              }
            : path.endsWith('/api/catalog/style-families')
              ? catalog
              : path.endsWith('/api/catalog/audio-styles')
                ? { families: [] }
                : {};
        return Promise.resolve(
          new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }),
        );
      }),
    );
    renderScreen('/new?step=talk');

    await screen.findByRole('button', { name: 'Make the plan' });
    expect(calls.some((path) => path.endsWith('/api/v1/game-drafts'))).toBe(true);
    expect(calls.some((path) => path.includes('/api/v1/games'))).toBe(false);
  });

  it('retains the draft before waiting for game provisioning after Finish', async () => {
    const calls: string[] = [];
    let resolveGame!: (response: Response) => void;
    const gameProvisioning = new Promise<Response>((resolve) => {
      resolveGame = resolve;
    });
    vi.stubGlobal(
      'EventSource',
      class {
        addEventListener() {}
        close() {}
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((input: RequestInfo | URL) => {
        const path = String(input);
        calls.push(path);
        const body = path.endsWith('/api/v1/game-drafts')
          ? { draftId: 'd_1', jobId: 'draft:d_1', status: 'open' }
          : path.endsWith('/api/v1/game-drafts/d_1')
            ? {
                sessionId: 'd_1',
                chatJobId: 'draft:d_1',
                status: 'agreed',
                scope: {
                  session_id: 'd_1',
                  revision: 1,
                  title: 'Fox island',
                  summary: 'A small island game.',
                  scope: { included: ['island'], excluded: [] },
                  tickets: [{ key: 'game', skills: [], dependsOn: [], acceptanceCriteria: ['Can play.'] }],
                  complexity: 1,
                  open_questions: [],
                  ideas: [],
                },
              }
            : path.endsWith('/api/catalog/style-families')
              ? catalog
              : path.endsWith('/api/catalog/audio-styles')
                ? { families: [] }
                : {};
        if (path.endsWith('/api/v1/games')) return gameProvisioning;
        return Promise.resolve(
          new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }),
        );
      }),
    );
    const view = renderScreen('/new?step=talk');

    fireEvent.click(await screen.findByRole('button', { name: 'Make the plan' }));
    await waitFor(() => expect(calls.some((path) => path.endsWith('/api/v1/games'))).toBe(true));
    view.unmount();

    expect(calls.some((path) => path.endsWith('/api/v1/game-drafts/d_1/abandon'))).toBe(false);
    await act(async () => {
      resolveGame(
        new Response(JSON.stringify({ id: 'g_1' }), { status: 201, headers: { 'content-type': 'application/json' } }),
      );
      await gameProvisioning;
    });
  });

  it('browses sound albums, plays a track and sends its review note into the brief', async () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
    const song = {
      id: 't1:wilder',
      title: 'Wilder',
      kind: 'music',
      pack: { id: 'sidetrax-42', title: 'Serenity', vendor: 'sidetrax' },
      license: 'sidetrax-royalty-free',
      rights: { uses: ['in-game'], attribution: null },
      aiGenerated: false,
      usedIn: [],
      previews: { thumb: '/api/catalog/serenity.webp', source: '/api/catalog/wilder.ogg' },
      waveform: { url: '/api/catalog/wilder.json', peaks: [0.3, 0.7] },
      durationSeconds: 111,
    };
    const draftChoices: { title?: string; other?: string }[] = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      if (path.endsWith('/api/v1/game-drafts') && init?.method === 'POST') {
        draftChoices.push(JSON.parse(String(init.body)).choices);
        return new Response(null, { status: 503 });
      }
      if (path.endsWith('/api/v1/new-game/logos')) {
        return Response.json({ id: 'default-logo', status: 'pending', options: [] }, { status: 202 });
      }
      if (path.endsWith('/api/v1/new-game/logos/default-logo')) {
        return Response.json({ id: 'default-logo', status: 'pending', options: [] });
      }
      if (path.endsWith('/api/catalog/packs')) {
        return Response.json({ packs: [{ id: 'sidetrax-42', title: 'Serenity' }] });
      }
      if (path.endsWith('/api/catalog/browser')) {
        const browse = JSON.parse(String(init?.body));
        if (browse.path.length === 1) {
          return Response.json(
            browserPage({
              categories: [{ id: 'music', label: 'Music', count: 2, packs: 1, samples: [song] }],
            }),
          );
        }
        if (browse.path.length === 2 && !browse.q) {
          return Response.json(
            browserPage({
              categories: [{ id: 'chiptune', label: 'Chiptune', count: 1, packs: 1, samples: [song] }],
            }),
          );
        }
        return Response.json(browserPage({ assets: [song], packs: { 'sidetrax-42': 1 } }));
      }
      return Response.json(catalogResponse);
    });
    vi.stubGlobal('fetch', fetcher);
    const { container } = renderScreen('/new?step=sound');

    expect(screen.getByRole('heading', { name: 'Sound' })).toBeVisible();
    expect(document.querySelector('.new-dots')).toHaveAttribute('aria-label', 'Step 9 of 11');
    fireEvent.click(await screen.findByRole('button', { name: 'Music, 2 assets' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Chiptune, 1 assets' }));
    const preview = await screen.findByRole('button', { name: 'Play Wilder' });
    expect(preview.querySelector('img')).toHaveAttribute('src', song.previews.thumb);
    const album = screen.getByRole('group', { name: 'Serenity' });
    expect(album.querySelector('.asset-browser-track-wave')).toBeVisible();
    expect(screen.getByText('1:51')).toBeVisible();
    const audio = container.querySelector('audio')!;
    fireEvent.click(preview);
    expect(play).toHaveBeenCalled();
    expect(audio.getAttribute('src')).toBe(song.previews.source);
    fireEvent.click(button('Review Wilder'));
    fireEvent.click(button('Details'));
    expect(pause).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getAllByRole('button', { name: 'Back' })[0]!);

    expect(button('Skip')).toBeVisible();
    fireEvent.click(button('Select Wilder'));
    expect(button('Select Wilder')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(button('Allow the selection'));
    expect(button('Review Wilder, thumbs up')).toBeVisible();
    fireEvent.click(button('Select Wilder, Allowed'));
    fireEvent.click(button('Add a note to the selection'));
    const review = screen.getByRole('dialog', { name: '1 selected' });
    fireEvent.change(within(review).getByRole('textbox', { name: 'Note' }), { target: { value: 'Use for the hub.' } });
    fireEvent.click(within(review).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '1 selected' })).toBeNull());
    expect(button('Review Wilder, thumbs up, has a note')).toBeVisible();
    fireEvent.click(button('Filter by pack'));
    const mobilePacks = container.querySelector<HTMLElement>('.asset-browser-column > [aria-label="Packs"]')!;
    fireEvent.click(within(mobilePacks).getByRole('button', { name: 'Serenity' }));
    await waitFor(() =>
      expect(fetcher).toHaveBeenCalledWith(
        '/api/catalog/browser',
        expect.objectContaining({
          body: expect.stringContaining('"packs":["sidetrax-42"]'),
        }),
      ),
    );
    for (const [path, init] of fetcher.mock.calls) {
      if (String(path).endsWith('/api/catalog/browser')) expect(JSON.parse(String(init?.body)).use).toBe('in-game');
    }
    fireEvent.change(screen.getByRole('textbox', { name: 'Search music and sound effects' }), {
      target: { value: 'wilder' },
    });
    await waitFor(() =>
      expect(fetcher).toHaveBeenCalledWith(
        '/api/catalog/browser',
        expect.objectContaining({ body: expect.stringContaining('"q":"wilder"') }),
      ),
    );
    fireEvent.click(button('Next'));
    expect(await screen.findByRole('heading', { name: 'Logo' })).toBeVisible();
    skipLogoThenBackgroundTab();
    expect(await screen.findByRole('heading', { name: 'Talk it through' })).toBeVisible();
    await waitFor(() =>
      expect(draftChoices).toContainEqual(
        expect.objectContaining({
          title: 'New game',
          other: 'Sound (Wilder [t1:wilder]): Use for the hub.',
        }),
      ),
    );
  });
});
