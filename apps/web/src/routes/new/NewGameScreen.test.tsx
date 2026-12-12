import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router';

import { NewGameScreen } from './NewGameScreen';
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

type CatalogPackFixture = {
  id: string;
  name: string;
  thumbnailId: string | null;
  aiGenerated: boolean;
  cameras?: string[];
  settings?: string[];
};
let catalogResponse: unknown[] = catalog;

/** The catalog plus a 3D look whose cameras come from its packs, not a hardcoded set. */
function withLowPoly(packs: CatalogPackFixture[], views = ['follow', 'fps']) {
  catalogResponse = [
    ...catalog,
    {
      ...catalog[0]!,
      id: 'low-poly-3d',
      label: 'Low poly',
      dimension: '3d',
      views,
      sets: [],
      packs: packs.map((pack) => ({ ...pack, tags: [] })),
    },
  ];
}

async function openLook(tab: string, look: string) {
  renderScreen('/new?step=family');
  fireEvent.click(await screen.findByRole('button', { name: tab }));
  fireEvent.click(screen.getByRole('button', { name: `Select ${look}` }));
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
}

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockImplementation((input: RequestInfo | URL) => {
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

function button(label: string): HTMLButtonElement {
  return screen.getByRole<HTMLButtonElement>('button', { name: label });
}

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
    expect(container.querySelector('.new-game-head > .new-dots')).toHaveAttribute('aria-label', 'Step 1 of 10');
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

  it('reports an unavailable Adjust catalogue and retries it', async () => {
    let attempts = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((input: RequestInfo | URL) => {
        if (String(input).endsWith('/api/catalog/audio-styles'))
          return Promise.resolve(Response.json({ families: [] }));
        if (String(input).includes('/api/catalog/usage?')) return Promise.resolve(Response.json({ count: 0 }));
        if (String(input).endsWith('/api/catalog/packs')) return Promise.resolve(Response.json({ packs: [] }));
        if (String(input).includes('/api/catalog/assets?'))
          return Promise.resolve(
            Response.json({ assets: [], facets: { pack: { 'smallscaleint-knight': 1 } }, nextCursor: null }),
          );
        attempts += 1;
        return Promise.resolve(attempts === 1 ? new Response('', { status: 503 }) : Response.json(catalog));
      }),
    );
    renderScreen('/new?step=adjust');
    expect(await screen.findByRole('alert')).toHaveTextContent('Asset choices are unavailable.');
    expect(screen.getByRole('button', { name: 'Retry' })).toHaveClass('ogm-glass-button');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('button', { name: 'SmallScaleInt' })).toBeVisible();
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
    expect(button('Fantasy')).toBeEnabled();
    expect(button('Fantasy').querySelector('img')).toHaveAttribute('src', `/blobs/sha256/${'a'.repeat(64)}`);
    expect(button('Sci-fi')).toBeDisabled();
    expect(button('Western')).toBeDisabled();
    fireEvent.click(button('Fantasy'));
    fireEvent.click(button('Next'));
    fireEvent.click(button('Solo'));
    fireEvent.click(button('Next'));

    expect(await screen.findByRole('heading', { name: 'Adjust' })).toBeVisible();
    fireEvent.click(button('Skip'));
    expect(await screen.findByRole('heading', { name: 'Start with' })).toBeVisible();
    await waitFor(() => expect(button('Skip')).toBeEnabled());
    fireEvent.click(button('Skip'));
    expect(await screen.findByRole('heading', { name: 'Fonts' })).toBeVisible();
    fireEvent.click(button('Skip'));
    expect(await screen.findByRole('heading', { name: 'Sound' })).toBeVisible();
    fireEvent.click(button('Skip'));
    expect(await screen.findByRole('heading', { name: 'Talk it through' })).toBeVisible();
  });

  it('offers worlds from the selected style without asking for a camera', async () => {
    withLowPoly([
      { id: 'keep', name: 'Keep', thumbnailId: null, aiGenerated: false, cameras: ['side'], settings: ['castle'] },
      {
        id: 'station',
        name: 'Station',
        thumbnailId: null,
        aiGenerated: false,
        cameras: ['isometric'],
        settings: ['sci-fi'],
      },
    ]);
    await openLook('Low poly', 'Low poly');
    expect(screen.getByRole('heading', { name: 'World' })).toBeVisible();
    expect(button('Fantasy')).toBeEnabled();
    expect(button('Sci-fi')).toBeEnabled();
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
            JSON.stringify(String(input).endsWith('/audio-styles') ? { families: [] } : [...catalog, tabletop]),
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

    await screen.findByRole('button', { name: 'Finish' });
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

    fireEvent.click(await screen.findByRole('button', { name: 'Finish' }));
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

  it('lists owned songs by artist, plays one and records a like as a wanted asset (#1693)', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
    const song = (id: string, title: string, seconds: number) => ({
      id,
      title,
      kind: 'music',
      pack: { id: 'sidetrax-42', title: 'Serenity', vendor: 'sidetrax' },
      license: 'sidetrax-royalty-free',
      rights: { uses: ['in-game'], attribution: null },
      aiGenerated: false,
      usedIn: [],
      genres: ['ambient'],
      previews: { clip: `/api/catalog/assets/${id}/media/clip` },
      waveform: {
        url: `/api/catalog/assets/${id}/waveform`,
        source: `/api/catalog/assets/${id}/media/clip`,
        ...(id === 't1:a' ? { peaks: [0.8, 0.1] } : {}),
      },
      durationSeconds: seconds,
    });
    const requests: string[] = [];
    const draftContexts: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
        const path = String(input);
        requests.push(path);
        if (path.endsWith('/api/v1/game-drafts') && init?.method === 'POST') {
          draftContexts.push(JSON.parse(String(init.body)).choices.other);
          return Promise.resolve(new Response(null, { status: 503 }));
        }
        if (path.endsWith('/waveform')) return Promise.resolve(Response.json({ peaks: [0.2, 0.7] }));
        if (path.endsWith('/api/catalog/packs'))
          return Promise.resolve(
            Response.json({
              packs: [
                {
                  id: 'sidetrax-42',
                  title: 'Serenity',
                  vendor: 'sidetrax',
                  cover: '/api/catalog/assets/serenity/media/thumb',
                },
                { id: 'kenney-loops', title: 'Music Loops', vendor: 'kenney' },
              ],
            }),
          );
        if (path.includes('/api/catalog/assets?') && path.includes('pack=sidetrax-42')) {
          const assets = [song('t1:b', 'Wilder', 111), song('t1:a', 'Streamer', 392)];
          return Promise.resolve(
            Response.json({
              assets: path.includes('audioSort=title-asc') ? assets.reverse() : assets,
              facets: {},
              nextCursor: null,
            }),
          );
        }
        if (path.includes('/api/catalog/assets?'))
          return Promise.resolve(
            Response.json({
              assets: [],
              facets: { pack: { 'sidetrax-42': 2, 'kenney-loops': 5 }, genre: { ambient: 2, chiptune: 5 } },
              nextCursor: null,
            }),
          );
        return Promise.resolve(Response.json(catalogResponse));
      }),
    );
    renderScreen('/new?step=sound');

    expect(await screen.findByRole('heading', { name: 'Sound' })).toBeVisible();
    expect(document.querySelector('.new-dots')).toHaveAttribute('aria-label', 'Step 9 of 10');
    expect(await screen.findByText('Kenney')).toBeVisible();
    expect(await screen.findByText('Sidetrax')).toBeVisible();
    expect(requests.some((path) => path.includes('kind=music') && path.includes('use=in-game'))).toBe(true);
    expect(requests.some((path) => path.includes('use=all'))).toBe(false);

    const album = screen.getByRole('region', { name: 'Serenity' });
    const header = within(album).getByRole('button', { name: /Serenity/ });
    expect(album).toHaveClass('ogm-glass-pane');
    expect(header.querySelector('img')).toHaveAttribute('src', '/api/catalog/assets/serenity/media/thumb');
    const rows = await within(album).findAllByRole('button', { name: /^Play / }, { timeout: 10_000 });
    expect(requests.some((path) => path.includes('pack=sidetrax-42') && path.includes('limit=12'))).toBe(true);
    expect(rows.map((row) => row.getAttribute('aria-label'))).toEqual(['Play Wilder', 'Play Streamer']);
    fireEvent.click(screen.getByRole('button', { name: 'Sort: pack order' }));
    expect(screen.getByRole('button', { name: 'Sort: A to Z' })).toHaveTextContent('A–Z');
    await waitFor(() =>
      expect(
        within(album)
          .getAllByRole('button', { name: /^Play / })
          .map((row) => row.getAttribute('aria-label')),
      ).toEqual(['Play Streamer', 'Play Wilder']),
    );
    expect(requests.some((path) => path.includes('pack=sidetrax-42') && path.includes('audioSort=title-asc'))).toBe(
      true,
    );
    expect(screen.getByText('6:32')).toBeVisible();
    await waitFor(() => {
      const waveforms = Array.from(album.querySelectorAll('.catalogue-waveform-base'), (wave) =>
        wave.getAttribute('d'),
      );
      expect(waveforms).toHaveLength(2);
      expect(waveforms.every((path) => path !== 'M0 25H100')).toBe(true);
      expect(waveforms[0]).not.toBe(waveforms[1]);
    });
    expect(new Set(requests.filter((path) => path.endsWith('/waveform')))).toEqual(
      new Set(['/api/catalog/assets/t1:b/waveform']),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Play Wilder' }));
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Pause Wilder' })).toHaveAttribute('aria-pressed', 'true');
    expect(
      Array.from(album.querySelectorAll('.ogm-sound-track .ogm-sound-cover img'), (image) => image.getAttribute('src')),
    ).toEqual(Array(2).fill('/api/catalog/assets/serenity/media/thumb'));

    expect(button('Skip')).toBeVisible();
    fireEvent.click(within(album).getByRole('checkbox', { name: 'Select Wilder' }));
    fireEvent.click(screen.getByRole('button', { name: 'Thumbs up on the selection' }));
    expect(within(album).getByRole('checkbox', { name: 'Wilder, allowed. Select' })).toBeVisible();
    fireEvent.click(within(album).getByRole('checkbox', { name: 'Select Streamer' }));
    fireEvent.click(screen.getByRole('button', { name: 'Thumbs down on the selection' }));
    expect(within(album).getByRole('checkbox', { name: 'Streamer, disliked. Select' })).toBeVisible();
    fireEvent.click(within(album).getByRole('checkbox', { name: 'Wilder, allowed. Select' }));
    fireEvent.click(screen.getByRole('button', { name: 'Note on the selection' }));
    const note = screen.getByRole('dialog', { name: 'Note on the selection' });
    fireEvent.change(within(note).getByRole('textbox', { name: 'Note' }), { target: { value: 'Use for the hub.' } });
    fireEvent.click(within(note).getByRole('button', { name: 'Done' }));
    expect(screen.getByText('Added to the brief')).toBeVisible();
    fireEvent.click(within(album).getByRole('checkbox', { name: 'Streamer, disliked. Select' }));
    fireEvent.click(screen.getByRole('button', { name: 'Thumbs down on the selection' }));
    expect(within(album).getByRole('checkbox', { name: 'Select Streamer' })).toBeVisible();
    fireEvent.click(button('Next'));
    expect(await screen.findByRole('heading', { name: 'Talk it through' })).toBeVisible();
    await waitFor(() => expect(draftContexts).toContain('Sound (Wilder [t1:b]): Use for the hub.'));
  });

  it('narrows the Sound list by genre from the sort and filter sheet (#1693)', async () => {
    const requests: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((input: RequestInfo | URL) => {
        const path = String(input);
        requests.push(path);
        if (path.endsWith('/api/catalog/packs'))
          return Promise.resolve(
            Response.json({ packs: [{ id: 'kenney-loops', title: 'Music Loops', vendor: 'kenney' }] }),
          );
        if (path.includes('/api/catalog/assets?'))
          return Promise.resolve(
            Response.json({
              assets: [],
              facets: { pack: { 'kenney-loops': 5 }, genre: { ambient: 2, chiptune: 5 } },
              nextCursor: null,
            }),
          );
        return Promise.resolve(Response.json(catalogResponse));
      }),
    );
    renderScreen('/new?step=sound');
    fireEvent.click(await screen.findByRole('button', { name: 'Filters' }));
    const sheet = await screen.findByRole('dialog', { name: 'Sort and filter' });
    expect(sheet).toHaveClass('ogm-glass-sheet');
    const pack = await within(sheet).findByRole('checkbox', { name: 'Music Loops' });
    expect(pack.closest('label')).toHaveClass('ogm-glass-checkbox');
    expect(pack).not.toBeChecked();
    fireEvent.click(pack);
    expect(pack).toBeChecked();
    fireEvent.click(pack);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Chiptune' }));
    const path = screen.getByRole('navigation', { name: 'Breadcrumbs' });
    expect(within(path).getByText('Chiptune')).toHaveAttribute('aria-current', 'page');
    await waitFor(() => expect(requests.some((path) => path.includes('genre=chiptune'))).toBe(true));
    fireEvent.click(within(path).getByRole('button', { name: 'Sounds' }));
    fireEvent.click(screen.getByRole('button', { name: 'SFX' }));
    expect(within(path).getByText('SFX')).toHaveAttribute('aria-current', 'page');
    await waitFor(() => expect(requests.some((path) => path.includes('kind=sfx'))).toBe(true));
  });
});
