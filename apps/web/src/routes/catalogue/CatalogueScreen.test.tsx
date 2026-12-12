import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CatalogueScreen, assetLicence } from './CatalogueScreen';
import type { Asset } from './api';

afterEach(() => vi.unstubAllGlobals());

/** A pack's asset level: Art → 3D → Low poly → Pack. */
const leaf = '/all/catalogue?at=3d&style=low-poly&pack=pack';
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
const asset = (id: string, title: string, kind = 'model') => ({
  id,
  title,
  kind,
  pack: { id: 'pack', title: 'Pack' },
  license: 'CC0',
  rights: { uses: ['in-game', 'style-reference'], attribution: null },
  aiGenerated: false,
  usedIn: [],
  previews: {},
});
function renderAt(entry: string | { pathname: string; search?: string; state?: unknown }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  function Where() {
    const location = useLocation();
    return <p data-testid="where">{`${location.pathname}${location.search}`}</p>;
  }
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/all/catalogue" element={<CatalogueScreen />} />
          <Route path="/all/catalogue/asset/:assetId" element={<Where />} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('catalogue screen', () => {
  it("shows a loading state while a pack's assets are pending", () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>(() => {})),
    );
    renderAt(leaf);
    expect(screen.getByRole('status')).toHaveTextContent('Loading assets');
  });

  it('opens the group an older kind link names and keeps its search', async () => {
    const requests: URL[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        requests.push(new URL(input, 'http://localhost'));
        return json({ assets: [], facets: {}, packs: [], nextCursor: null });
      }),
    );
    renderAt('/all/catalogue?kind=music&q=dungeon');
    expect(screen.getByRole('textbox', { name: 'Search the catalogue' })).toHaveValue('dungeon');
    expect(await screen.findByRole('heading', { name: 'All music' })).toBeInTheDocument();
    await waitFor(() =>
      expect(
        requests.some(
          (url) => url.searchParams.getAll('kind').join() === 'music' && url.searchParams.get('q') === 'dungeon',
        ),
      ).toBe(true),
    );
  }, 60_000);

  it('drills Art → 3D → Low poly → a pack to its assets, then steps back up and closes to where it opened', async () => {
    const requests: URL[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        const url = new URL(input, 'http://localhost');
        requests.push(url);
        if (url.pathname.endsWith('/packs'))
          return json({ packs: [{ id: 'kaykit-dungeon', title: 'KayKit Dungeon' }] });
        const kinds = url.searchParams.getAll('kind');
        const facets = kinds.includes('model')
          ? {
              style: { 'chunky-low-poly': 3, 'simple-low-poly': 2, photoreal: 1 },
              pack: url.searchParams.has('style') ? { 'kaykit-dungeon': 5 } : { 'kaykit-dungeon': 5, scans: 1 },
            }
          : { pack: { other: 4 } };
        return json({ assets: [asset('kaykit/barrel', 'Barrel')], facets, nextCursor: null });
      }),
    );
    renderAt({ pathname: '/all/catalogue', state: { from: '/all?sort=recent' } });
    // Core #2423: catalogue cards and round controls are the UI library's.
    expect(await screen.findByRole('button', { name: /^Art/ }, { timeout: 30_000 })).toHaveClass(
      'ogm-glass-button',
      'ogm-shape-card',
    );
    fireEvent.click(await screen.findByRole('button', { name: /^Art/ }, { timeout: 30_000 }));
    fireEvent.click(await screen.findByRole('button', { name: /^3D/ }, { timeout: 30_000 }));
    // The three low-poly families read as one card holding all their assets.
    fireEvent.click(await screen.findByRole('button', { name: /^Low poly/ }, { timeout: 30_000 }));
    expect(screen.queryByRole('button', { name: /^Simple/ })).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: /^KayKit Dungeon/ }, { timeout: 30_000 }));
    await screen.findByRole('button', { name: 'Barrel, Pack' }, { timeout: 30_000 });
    expect(screen.getByRole('heading', { name: 'KayKit Dungeon' })).toBeInTheDocument();
    const page = requests.find((url) => url.searchParams.get('limit') === '48')!;
    expect(page.searchParams.getAll('kind')).toEqual(['model', 'animation']);
    expect(page.searchParams.getAll('style')).toEqual(['simple-low-poly', 'chunky-low-poly', 'detailed-low-poly']);
    expect(page.searchParams.getAll('pack')).toEqual(['kaykit-dungeon']);
    expect(
      within(screen.getByRole('navigation', { name: 'Catalogue path' })).getByRole('link', { name: 'Low poly' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back' })).toHaveClass('ogm-glass-orb');
    expect(screen.getByRole('button', { name: 'Close catalogue' })).toHaveClass('ogm-glass-orb');
    expect(screen.getByRole('button', { name: 'Filters' })).toHaveClass('ogm-glass-orb', 'ogm-tone-glass');
    fireEvent.click(screen.getByRole('button', { name: 'Filters' }));
    expect(screen.getByRole('button', { name: 'Filters' })).toHaveClass('ogm-tone-info');
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByRole('heading', { name: 'Low poly' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close catalogue' }));
    expect(screen.getByTestId('where')).toHaveTextContent('/all?sort=recent');
  }, 60_000);

  it('groups audio as music, sound effects, voices and interface sounds', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        const url = new URL(input, 'http://localhost');
        if (url.pathname.endsWith('/packs')) return json({ packs: [] });
        return json({ assets: [], facets: { pack: { a: 2 }, type: { ui: 1, impact: 1 } }, nextCursor: null });
      }),
    );
    renderAt('/all/catalogue?at=audio');
    for (const name of ['Music', 'Sound effects', 'Voices', 'Interface sounds'])
      expect(
        await screen.findByRole('button', { name: new RegExp(`^${name}`) }, { timeout: 30_000 }),
      ).toBeInTheDocument();
  }, 60_000);

  it('offers only filter choices that still match, lets several be chosen, and has no licence filter', async () => {
    const requests: URL[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        const url = new URL(input, 'http://localhost');
        requests.push(url);
        if (url.pathname.endsWith('/packs')) return json({ packs: [] });
        // The server counts facets over matches; a chosen kind narrows the type counts.
        const animationsOnly = url.searchParams.getAll('kind').join() === 'animation';
        return json({
          assets: [],
          facets: {
            kind: { model: 4, animation: 1 },
            type: animationsOnly ? { humanoid: 1 } : { character: 2, road: 1, prop: 1 },
          },
          nextCursor: null,
        });
      }),
    );
    renderAt(leaf);
    const types = await screen.findByRole('group', { name: 'Type' }, { timeout: 30_000 });
    expect(within(types).queryByRole('button', { name: 'Humanoids' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Licence' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'License' })).toBeNull();
    fireEvent.click(within(types).getByRole('button', { name: 'Characters' }));
    fireEvent.click(within(screen.getByRole('group', { name: 'Type' })).getByRole('button', { name: 'Roads' }));
    await waitFor(() =>
      expect(
        requests.some(
          (url) =>
            url.searchParams.get('limit') === '48' && url.searchParams.getAll('type').join() === 'character,road',
        ),
      ).toBe(true),
    );
    // The type choices themselves are counted without the type filter, so a second type stays on offer.
    expect(
      requests.some(
        (url) =>
          url.searchParams.get('limit') === '1' &&
          !url.searchParams.has('type') &&
          url.searchParams.getAll('pack').join() === 'pack',
      ),
    ).toBe(true);
    const kinds = await screen.findByRole('group', { name: 'Kind' }, { timeout: 30_000 });
    fireEvent.click(within(kinds).getByRole('button', { name: 'Animations' }));
    await waitFor(() =>
      expect(
        within(screen.getByRole('group', { name: 'Type' })).getByRole('button', { name: 'Humanoids' }),
      ).toBeInTheDocument(),
    );
  }, 60_000);

  // Kevin (2026-11-28, #1549): "Tabletop assets" gathers board-game, card and dice packs from every style.
  it('offers a Tabletop assets chip that narrows a search across styles and keeps listing assets', async () => {
    const requests: URL[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        const url = new URL(input, 'http://localhost');
        requests.push(url);
        if (url.pathname.endsWith('/packs')) return json({ packs: [] });
        return json({
          assets: [],
          facets: { style: { 'chunky-low-poly': 2, 'flat-cartoon': 3 }, tag: { 'use:tabletop': 5 } },
          nextCursor: null,
        });
      }),
    );
    renderAt('/all/catalogue?at=art&q=dice');
    const tags = await screen.findByRole('group', { name: 'Tags' }, { timeout: 30_000 });
    fireEvent.click(within(tags).getByRole('button', { name: 'Tabletop assets' }));
    await waitFor(() =>
      expect(
        requests.some(
          (url) =>
            url.searchParams.get('limit') === '48' &&
            url.searchParams.get('tag') === 'use:tabletop' &&
            url.searchParams.get('q') === 'dice',
        ),
      ).toBe(true),
    );
    // Clearing the words keeps the tagged list, since the tag spans every style and pack.
    fireEvent.change(screen.getByRole('textbox', { name: 'Search the catalogue' }), { target: { value: '' } });
    await waitFor(() =>
      expect(
        requests.some(
          (url) =>
            url.searchParams.get('limit') === '48' &&
            url.searchParams.get('tag') === 'use:tabletop' &&
            !url.searchParams.get('q'),
        ),
      ).toBe(true),
    );
    expect(
      within(screen.getByRole('group', { name: 'Tags' })).getByRole('button', { name: 'Tabletop assets' }),
    ).toHaveAttribute('aria-pressed', 'true');
  }, 60_000);

  it('offers no Tabletop assets chip inside one pack', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        const url = new URL(input, 'http://localhost');
        if (url.pathname.endsWith('/packs')) return json({ packs: [] });
        return json({
          assets: [],
          facets: { kind: { model: 4, animation: 1 }, tag: { 'use:tabletop': 5 } },
          nextCursor: null,
        });
      }),
    );
    renderAt(leaf);
    await screen.findByRole('group', { name: 'Kind' }, { timeout: 30_000 });
    expect(screen.queryByRole('group', { name: 'Tags' })).toBeNull();
  }, 60_000);

  it('carries the selected game rig into an asset detail', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        json({ assets: [asset('motion', 'Motion', 'animation')], facets: {}, nextCursor: null, packs: [] }),
      ),
    );
    renderAt(`${leaf}&rig=hero%2Fknight`);
    fireEvent.click(await screen.findByRole('button', { name: 'Motion, Pack' }, { timeout: 30_000 }));
    expect(screen.getByTestId('where')).toHaveTextContent('/all/catalogue/asset/motion?rig=hero%2Fknight');
  }, 60_000);

  it('allows retry when the first page cannot load', async () => {
    let requests = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        const url = new URL(input, 'http://localhost');
        if (url.pathname.endsWith('/packs')) return json({ packs: [] });
        if (url.searchParams.get('limit') === '1') return json({ assets: [], facets: {} });
        requests++;
        return requests === 1
          ? new Response('{}', { status: 500 })
          : json({ assets: [], facets: {}, nextCursor: null });
      }),
    );
    renderAt(leaf);
    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }, { timeout: 30_000 }));
    await screen.findByText('No assets found.', {}, { timeout: 30_000 });
    expect(requests).toBe(2);
  }, 60_000);
});

describe('licence display', () => {
  it('shows NoAI for restricted style reference and CC0 for unrestricted CC0 assets', () => {
    const base = { license: 'CC0-1.0', rights: { uses: ['in-game', 'style-reference'], attribution: null } } as Asset;
    expect(assetLicence(base)).toBe('CC0');
    expect(assetLicence({ ...base, rights: { uses: [], attribution: null } })).toBe('Restricted');
    expect(assetLicence({ ...base, rights: { uses: ['vision-input'], attribution: null } })).toBe('Reference');
    expect(
      assetLicence({
        ...base,
        license: 'LicenseRef-Proprietary',
        rights: { uses: ['in-game'], attribution: null },
      }),
    ).toBe('NoAI');
    expect(assetLicence({ ...base, rights: { uses: ['in-game', 'vision-input'], attribution: null } })).toBe('CC0');
  });
});

it('groups adjacent results by pack without changing the API order', async () => {
  const asset = (id: string, pack: string) => ({
    id,
    title: id,
    kind: 'model',
    pack: { id: pack, title: pack },
    license: 'CC0-1.0',
    rights: { uses: ['in-game', 'style-reference'], attribution: null },
    aiGenerated: false,
    usedIn: [],
    previews: {},
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            assets: [asset('one', 'Pack A'), asset('two', 'Pack B'), asset('three', 'Pack A')],
            facets: {},
            nextCursor: null,
          }),
          { headers: { 'content-type': 'application/json' } },
        ),
    ),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[leaf]}>
        <CatalogueScreen />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await screen.findByRole('button', { name: 'one, Pack A' }, { timeout: 30_000 });
  const groups = screen.getAllByRole('group').filter((group) => group.getAttribute('aria-label')?.startsWith('Pack'));
  expect(groups.map((group) => group.getAttribute('aria-label'))).toEqual(['Pack A', 'Pack B', 'Pack A']);
}, 60_000);

it('stops automatic pagination after a failed page and retries only on request', async () => {
  let intersect: IntersectionObserverCallback | undefined;
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: IntersectionObserverCallback) {
        intersect = callback;
      }
      observe() {}
      disconnect() {
        intersect = undefined;
      }
    },
  );
  let pages = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      const url = new URL(input, 'http://localhost');
      if (url.pathname.endsWith('/packs')) return new Response(JSON.stringify({ packs: [] }));
      if (url.searchParams.has('cursor')) {
        pages++;
        if (pages === 1) return new Response('{}', { status: 500 });
        return new Response(JSON.stringify({ assets: [], facets: {}, nextCursor: null }));
      }
      return new Response(JSON.stringify({ assets: [], facets: {}, nextCursor: 'next' }));
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[leaf]}>
        <CatalogueScreen />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(intersect).toBeDefined());
  intersect?.([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver);
  const retry = await screen.findByRole('button', { name: 'Retry' }, { timeout: 30_000 });
  expect(retry).toHaveClass('ogm-glass-button');
  expect(intersect).toBeUndefined();
  expect(pages).toBe(1);
  fireEvent.click(retry);
  await waitFor(() => expect(pages).toBe(2));
}, 60_000);

it('refreshes a cached first page once when its cursor expires', async () => {
  let intersect: IntersectionObserverCallback | undefined;
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: IntersectionObserverCallback) {
        intersect = callback;
      }
      observe() {}
      disconnect() {
        intersect = undefined;
      }
    },
  );
  let firstPages = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      const url = new URL(input, 'http://localhost');
      if (url.pathname.endsWith('/packs')) return new Response(JSON.stringify({ packs: [] }));
      if (url.searchParams.has('cursor')) return new Response('{}', { status: 409 });
      if (url.searchParams.get('limit') === '1') return new Response(JSON.stringify({ assets: [], facets: {} }));
      firstPages++;
      return new Response(JSON.stringify({ assets: [], facets: {}, nextCursor: `cursor-${firstPages}` }));
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[leaf]}>
        <CatalogueScreen />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(intersect).toBeDefined());
  intersect?.([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver);
  await waitFor(() => expect(firstPages).toBe(2));
  await waitFor(() => expect(intersect).toBeDefined());
  intersect?.([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver);
  await screen.findByRole('button', { name: 'Retry' }, { timeout: 30_000 });
  expect(firstPages).toBe(2);
}, 60_000);

it('loads server peaks for audio tiles and shows playback progress without decoding audio in the browser', async () => {
  const instances: FakeAudio[] = [];
  class FakeAudio {
    src = '';
    paused = true;
    currentTime = 0;
    duration = 10;
    ontimeupdate: (() => void) | null = null;
    onended: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor() {
      instances.push(this);
    }
    play() {
      this.paused = false;
      return Promise.resolve();
    }
    pause() {
      this.paused = true;
    }
  }
  vi.stubGlobal('Audio', FakeAudio);
  const audio = {
    ...asset('sound', 'Rain', 'sfx'),
    previews: { source: '/api/catalog/media/rain.wav' },
    waveform: { url: '/api/catalog/assets/sound/waveform', source: '/api/catalog/media/rain.wav' },
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      const url = new URL(input, 'http://localhost');
      if (url.pathname.endsWith('/waveform')) return json({ peaks: [0.1, 0.9] });
      if (url.pathname.endsWith('/packs')) return json({ packs: [{ id: 'pack', title: 'Pack' }] });
      return json({ assets: [audio], facets: { pack: { pack: 1 } }, nextCursor: null });
    }),
  );
  const { container } = renderAt(leaf);
  const play = await screen.findByRole('button', { name: 'Play Rain' });
  await waitFor(() =>
    expect(container.querySelector('.catalogue-waveform-base')?.getAttribute('d')).not.toBe('M0 25H100'),
  );
  fireEvent.click(play);
  const instance = instances[0]!;
  expect(instance.src).toBe('/api/catalog/media/rain.wav');
  expect(screen.getByRole('button', { name: 'Pause Rain' })).toBeVisible();
  instance.currentTime = 4;
  act(() => instance.ontimeupdate?.());
  expect(container.querySelector('.catalogue-waveform rect')).toHaveAttribute('width', '40');
  fireEvent.click(screen.getByRole('button', { name: 'Pause Rain' }));
  expect(instance.paused).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Rain, Pack' }));
  expect(await screen.findByTestId('where')).toHaveTextContent('/all/catalogue/asset/sound');
});

it.each([false, true])('stops audio when filtering removes its tile (request fails: %s)', async (fails) => {
  const instances: FakeAudio[] = [];
  class FakeAudio {
    src = '';
    paused = true;
    duration = 1;
    currentTime = 0;
    constructor() {
      instances.push(this);
    }
    play() {
      this.paused = false;
      return Promise.resolve();
    }
    pause() {
      this.paused = true;
    }
  }
  vi.stubGlobal('Audio', FakeAudio);
  const sound = {
    ...asset('sound', 'Rain', 'sfx'),
    previews: { source: '/api/catalog/media/rain.wav' },
    waveform: { url: '/api/catalog/assets/sound/waveform', source: '/api/catalog/media/rain.wav' },
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      const url = new URL(input, 'http://localhost');
      if (url.pathname.endsWith('/packs')) return json({ packs: [{ id: 'pack', title: 'Pack' }] });
      if (url.searchParams.has('q') && fails) throw new Error('catalogue unavailable');
      return json({
        assets: url.searchParams.has('q') ? [] : [sound],
        facets: { pack: { pack: 1 } },
        nextCursor: null,
      });
    }),
  );
  renderAt(leaf);
  fireEvent.click(await screen.findByRole('button', { name: 'Play Rain' }));
  expect(instances[0]!.paused).toBe(false);
  fireEvent.change(screen.getByRole('textbox', { name: 'Search the catalogue' }), { target: { value: 'other' } });
  await waitFor(() => expect(instances[0]!.paused).toBe(true));
  expect(screen.queryByRole('button', { name: 'Pause Rain' })).toBeNull();
});

it('ignores a stale play rejection after the same track is restarted', async () => {
  const instances: FakeAudio[] = [];
  let rejectFirst!: (error: Error) => void;
  class FakeAudio {
    src = '';
    paused = true;
    duration = 1;
    currentTime = 0;
    calls = 0;
    constructor() {
      instances.push(this);
    }
    play() {
      this.paused = false;
      this.calls++;
      return this.calls === 1
        ? new Promise<void>((_resolve, reject) => {
            rejectFirst = reject;
          })
        : Promise.resolve();
    }
    pause() {
      this.paused = true;
    }
  }
  vi.stubGlobal('Audio', FakeAudio);
  const sound = {
    ...asset('sound', 'Rain', 'sfx'),
    previews: { source: '/api/catalog/media/rain.wav' },
    waveform: { url: '/api/catalog/assets/sound/waveform', source: '/api/catalog/media/rain.wav' },
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      const url = new URL(input, 'http://localhost');
      if (url.pathname.endsWith('/waveform')) return json({ peaks: [] });
      if (url.pathname.endsWith('/packs')) return json({ packs: [{ id: 'pack', title: 'Pack' }] });
      return json({ assets: [sound], facets: { pack: { pack: 1 } }, nextCursor: null });
    }),
  );
  renderAt(leaf);
  fireEvent.click(await screen.findByRole('button', { name: 'Play Rain' }));
  fireEvent.click(screen.getByRole('button', { name: 'Pause Rain' }));
  fireEvent.click(screen.getByRole('button', { name: 'Play Rain' }));
  await act(async () => {
    rejectFirst(new Error('old play aborted'));
    await Promise.resolve();
  });
  expect(instances[0]!.paused).toBe(false);
  expect(screen.getByRole('button', { name: 'Pause Rain' })).toBeVisible();
});

it('does not offer playback for an audio item whose clip is an image', async () => {
  const sound = {
    ...asset('sound', 'Rain', 'sfx'),
    previews: { clip: '/api/catalog/media/clip.webp' },
    waveform: { url: '/api/catalog/assets/sound/waveform' },
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      const url = new URL(input, 'http://localhost');
      if (url.pathname.endsWith('/packs')) return json({ packs: [{ id: 'pack', title: 'Pack' }] });
      return json({ assets: [sound], facets: { pack: { pack: 1 } }, nextCursor: null });
    }),
  );
  renderAt(leaf);
  expect(await screen.findByRole('button', { name: 'Play Rain' })).toBeDisabled();
});
