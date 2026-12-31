import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { CatalogueDetailScreen } from './CatalogueDetailScreen';

vi.mock('../../components/glass', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../components/glass')>();
  return {
    ...actual,
    AnimationPreview: ({
      rigSource,
      fallbackRigSource,
      onCompareChange,
    }: {
      rigSource?: string;
      fallbackRigSource?: string;
      onCompareChange?(value: boolean): void;
    }) => (
      <div>
        <span>Rig: {rigSource ?? 'none'}</span>
        <span>Stand-in: {fallbackRigSource ?? 'none'}</span>
        <button type="button" onClick={() => onCompareChange?.(true)}>
          Compare two
        </button>
      </div>
    ),
    ModelPreview: ({
      source,
      idle,
      related,
      onSelect,
    }: {
      source: string;
      idle?: { name: string };
      related: { id: string; title: string; selected: boolean }[];
      onSelect(id: string): void;
    }) => (
      <div>
        Model source: {source}
        {idle && <span>Idle: {idle.name}</span>}
        {related.map(({ id, title, selected }) => (
          <button key={id} type="button" disabled={selected} onClick={() => onSelect(id)}>
            Preview {title}
          </button>
        ))}
      </div>
    ),
    AudioPreview: ({
      tracks,
      candidates,
      onChoose,
      onKindChange,
    }: {
      tracks: { title: string }[];
      candidates: { title: string; url: string }[];
      onChoose(track: { title: string; url: string }): void;
      onKindChange(kind: 'music' | 'sfx'): void;
    }) => (
      <div>
        <span>Tracks: {tracks.map((t) => t.title).join(', ')}</span>
        <button type="button" onClick={() => onKindChange('sfx')}>
          SFX
        </button>
        <button type="button" onClick={() => onKindChange('music')}>
          Music
        </button>
        {candidates.map((candidate) => (
          <button key={candidate.url} type="button" onClick={() => onChoose(candidate)}>
            {candidate.title}
          </button>
        ))}
      </div>
    ),
    SheetPreview: ({ frameIndices, screenshots }: { frameIndices: number[]; screenshots: string[] }) => (
      <div>
        <span>Frames: {frameIndices.join(', ')}</span>
        <span>Stills: {screenshots.join(', ')}</span>
      </div>
    ),
  };
});

afterEach(() => vi.unstubAllGlobals());
const item = (id: string, kind: string) => ({
  id,
  title: id,
  kind,
  pack: { id: 'pack', title: 'Pack' },
  license: 'CC0',
  rights: { uses: ['in-game', 'style-reference'], attribution: null },
  aiGenerated: false,
  usedIn: [],
  previews: { source: `/api/catalog/assets/${id}/media/source` },
  clips: [],
});
function CatalogueHome() {
  const { search, state } = useLocation();
  return (
    <>
      <p>Catalogue home</p>
      <p>{search}</p>
      <p>{(state as { from?: string } | null)?.from}</p>
    </>
  );
}

function mount(id: string, catalogue?: { search: string; from: string }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const detail = `/all/catalogue/asset/${id}`;
  const entries = catalogue
    ? [
        { pathname: '/all/catalogue', search: catalogue.search, state: { from: catalogue.from } },
        { pathname: detail, state: { from: catalogue.from, catalogue: true } },
      ]
    : [detail];
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={entries}>
        <Routes>
          <Route path="/all/catalogue/asset/:assetId" element={<CatalogueDetailScreen />} />
          <Route path="/all/catalogue" element={<CatalogueHome />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

it('loads an authenticated model detail and returns to the catalogue', async () => {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify(item('ship', 'model'))));
  vi.stubGlobal('fetch', fetchMock);
  mount('ship');
  expect(await screen.findByText('Model source: /api/catalog/assets/ship/media/source')).toBeInTheDocument();
  expect(fetchMock).toHaveBeenCalledWith(
    '/api/catalog/assets/ship',
    expect.objectContaining({ credentials: 'include' }),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(screen.getByText('Catalogue home')).toBeInTheDocument();
});

function mockRelatedModels() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url.endsWith('/ship')) return Response.json(item('ship', 'model'));
      if (url.endsWith('/boat')) return Response.json(item('boat', 'model'));
      return Response.json({ assets: [item('ship', 'model'), item('boat', 'model')], facets: {}, nextCursor: null });
    }),
  );
}

it('returns from a related model to the same game-scoped catalogue and facets', async () => {
  mockRelatedModels();
  const search = '?game=sample&browse=3d&browse=lowpoly&fpack=pack';
  const from = '/g/sample?mode=edit&v=preview';
  mount('ship', { search, from });
  fireEvent.click(await screen.findByRole('button', { name: 'Preview boat' }));
  await screen.findByText('Model source: /api/catalog/assets/boat/media/source');
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(screen.getByText('Catalogue home')).toBeInTheDocument();
  expect(screen.getByText(search)).toBeInTheDocument();
  expect(screen.getByText(from)).toBeInTheDocument();
});

it('returns from a related model opened from a direct detail link to the catalogue', async () => {
  mockRelatedModels();
  mount('ship?rig=hero');
  fireEvent.click(await screen.findByRole('button', { name: 'Preview boat' }));
  await screen.findByText('Model source: /api/catalog/assets/boat/media/source');
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(screen.getByText('Catalogue home')).toBeInTheDocument();
  expect(screen.getByText('?rig=hero')).toBeInTheDocument();
});

it('preserves a catalogue id containing slashes when requesting its detail', async () => {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify(item('pack/sword', 'model'))));
  vi.stubGlobal('fetch', fetchMock);
  mount('pack%2Fsword');
  await screen.findByText('pack/sword');
  expect(fetchMock).toHaveBeenCalledWith(
    '/api/catalog/assets/pack%2Fsword',
    expect.objectContaining({ credentials: 'include' }),
  );
});

it('selects an idle clip only when the model and animation rig ids match', async () => {
  const model = { ...item('knight', 'model'), rigId: 'rig:shared' };
  const wrong = {
    ...item('wrong', 'animation'),
    targetRigId: 'rig:other',
    clips: [{ name: 'Wrong', canonical: 'idle', duration_s: 1 }],
  };
  const right = {
    ...item('right', 'animation'),
    targetRigId: 'rig:shared',
    clips: [{ name: 'Idle_A', canonical: 'idle', duration_s: 1 }],
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async (url: string) =>
        new Response(
          JSON.stringify(
            url.includes('kind=animation')
              ? { assets: [wrong, right], facets: {}, nextCursor: null }
              : url.includes('?')
                ? { assets: [model], facets: {}, nextCursor: null }
                : model,
          ),
        ),
    ),
  );
  mount('knight');
  expect(await screen.findByText('Idle: Idle_A')).toBeInTheDocument();
});

it('loads an explicitly supplied game rig through the catalogue before offering it', async () => {
  const animation = { ...item('motion', 'animation'), clips: [{ name: 'Walk', duration_s: 1 }] };
  const rig = item('hero', 'model');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => new Response(JSON.stringify(url.endsWith('/hero') ? rig : animation))),
  );
  mount('motion?rig=hero');
  expect(await screen.findByText('Rig: /api/catalog/assets/hero/media/source')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Compare two' }));
  expect(screen.getByRole('heading', { name: 'Compare' })).toBeVisible();
});

it('offers a compatible rig from another pack and uses a model as fallback for motion-only libraries', async () => {
  const animation = {
    ...item('motion', 'animation'),
    targetRigId: 'rig:shared',
    clips: [{ name: 'Walk', duration_s: 1 }],
  };
  const rig = { ...item('knight', 'model'), pack: { id: 'other', title: 'Other' }, rigId: 'rig:shared' };
  const match = { ...rig, id: 'mage', previews: { source: '/api/catalog/assets/mage/media/source' } };
  const mismatch = { ...item('wrong', 'model'), rigId: 'rig:other' };
  const fetchMock = vi.fn(async (url: string) =>
    Response.json(
      url.includes('modelRig=rig%3Ashared')
        ? { assets: [mismatch, rig, match], facets: {}, nextCursor: null }
        : animation,
    ),
  );
  vi.stubGlobal('fetch', fetchMock);
  mount('motion');
  expect(await screen.findByText('Rig: /api/catalog/assets/knight/media/source')).toBeInTheDocument();
  expect(screen.getByText('Stand-in: /api/catalog/assets/mage/media/source')).toBeInTheDocument();
  expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('modelRig=rig%3Ashared'), expect.anything());
});

it.each([
  [['in-game', 'style-reference'], false],
  [['style-reference'], true],
])('labels a map with rights to %j only when it is for reference', async (uses, labelled) => {
  const map = { ...item('town', 'map'), rights: { uses, attribution: null }, license: labelled ? 'Reference' : 'CC0' };
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(map)));
  mount('town');
  expect(await screen.findByRole('heading', { name: 'town' })).toBeVisible();
  expect(screen.queryByText('Reference') !== null).toBe(labelled);
  expect(screen.queryByText('CC0')).toBeNull();
});

it('compares audio with another accessible catalogue track', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async (url: string) =>
        new Response(
          JSON.stringify(
            url.includes('?')
              ? { assets: [item('first', 'music'), item('second', 'music')], facets: {}, nextCursor: null }
              : item('first', 'music'),
          ),
        ),
    ),
  );
  mount('first');
  expect(await screen.findByText('Tracks: first, second')).toBeInTheDocument();
});

it('does not play a different track when the selected audio has no accessible media', async () => {
  const missing = { ...item('missing', 'music'), previews: {} };
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async (url: string) =>
        new Response(
          JSON.stringify(
            url.includes('?') ? { assets: [item('other', 'music')], facets: {}, nextCursor: null } : missing,
          ),
        ),
    ),
  );
  mount('missing');
  expect(await screen.findByText('Preview unavailable')).toBeInTheDocument();
  expect(screen.getByText('Tracks:')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'other' })).not.toBeInTheDocument();
});

it('plays the sounds of an audio collection card that has none of its own', async () => {
  const collection = { ...item('playlist', 'music'), cardType: 'collection', previews: {} };
  const fetchMock = vi.fn(async (url: string) => {
    if (!url.includes('?')) return new Response(JSON.stringify(collection));
    const pack = new URL(url, 'https://app.test').searchParams.get('pack');
    const assets =
      // The pack's page can list the collection card itself; it has no sound, so it never plays or lists.
      pack === 'pack' ? [collection, item('track-1', 'music'), item('track-2', 'music')] : [item('elsewhere', 'music')];
    return new Response(JSON.stringify({ assets, facets: {}, nextCursor: null }));
  });
  vi.stubGlobal('fetch', fetchMock);
  mount('playlist');
  expect(await screen.findByText('Tracks: track-1, track-2')).toBeInTheDocument();
  expect(screen.queryByText('Preview unavailable')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'playlist' })).not.toBeInTheDocument();
});

it('can return to music after switching to an empty audio category', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async (url: string) =>
        new Response(
          JSON.stringify(
            url.includes('kind=sfx')
              ? { assets: [], facets: {}, nextCursor: null }
              : url.includes('?')
                ? { assets: [item('first', 'music')], facets: {}, nextCursor: null }
                : item('first', 'music'),
          ),
        ),
    ),
  );
  mount('first');
  expect(await screen.findByText('Tracks: first')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'SFX' }));
  expect(await screen.findByText('Preview unavailable')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Music' }));
  expect(await screen.findByText('Tracks: first')).toBeInTheDocument();
});

it('chooses another comparison track and can switch audio category', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async (url: string) =>
        new Response(
          JSON.stringify(
            url.includes('kind=sfx')
              ? { assets: [item('effect', 'sfx')], facets: {}, nextCursor: null }
              : url.includes('?')
                ? {
                    assets: [item('first', 'music'), item('second', 'music'), item('third', 'music')],
                    facets: {},
                    nextCursor: null,
                  }
                : item('first', 'music'),
          ),
        ),
    ),
  );
  mount('first');
  fireEvent.click(await screen.findByRole('button', { name: 'third' }));
  expect(await screen.findByText('Tracks: first, third')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'SFX' }));
  expect(await screen.findByText('Tracks: effect')).toBeInTheDocument();
});

it('does not use external media references', async () => {
  const bad = item('bad', 'model');
  bad.previews.source = 'https://example.com/model.glb';
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(bad))),
  );
  mount('bad');
  expect(await screen.findByText('Preview unavailable')).toBeInTheDocument();
});

it.each(['sprite', 'sheet', 'tile', 'effect'])(
  'uses indexed %s frames when the catalogue exposes a sheet',
  async (kind) => {
    const sprite = {
      ...item('sprite', kind),
      previews: {
        sheet: '/api/catalog/assets/sprite/media/sheet',
        specimen: '/api/catalog/assets/sprite/media/specimen',
        thumb: 'https://example.com/unsafe.png',
      },
      sprite: {
        sheet: { frame_w: 16, frame_h: 32, cols: 2, rows: 1 },
        animations: [{ name: 'walk', frames: [1, 0], fps: 8 }],
      },
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(sprite))),
    );
    mount('sprite');
    expect(await screen.findByText('Frames: 1, 0')).toBeInTheDocument();
    expect(screen.getByText('Stills: /api/catalog/assets/sprite/media/specimen')).toBeInTheDocument();
  },
);

// Rendered 3D packs (core #1519) are judged from their clips; a still alone hid the motion Kevin reviewed.
it('plays a collection clip, its portrait version first on phones, with the still as poster', async () => {
  const asset = {
    ...item('render', 'model'),
    cardType: 'collection',
    previews: {
      clip: '/api/catalog/assets/render/media/clip',
      phone: '/api/catalog/assets/render/media/phone',
      thumb: '/api/catalog/assets/render/media/thumb',
    },
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(asset))),
  );
  mount('render');
  const video = await screen.findByLabelText('render preview');
  expect(video).toHaveAttribute('poster', asset.previews.thumb);
  const sources = video.querySelectorAll('source');
  expect(sources[0]).toHaveAttribute('src', asset.previews.phone);
  expect(sources[0]).toHaveAttribute('media', '(orientation: portrait)');
  expect(sources[1]).toHaveAttribute('src', asset.previews.clip);
});

it('keeps the still for a collection whose clip is an audio sample', async () => {
  const asset = {
    ...item('music', 'audio'),
    cardType: 'collection',
    previews: { clip: '/api/catalog/assets/music/media/clip', thumb: '/api/catalog/assets/music/media/thumb' },
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(asset))),
  );
  mount('music');
  await screen.findAllByText('music');
  expect(screen.queryByLabelText('music preview')).toBeNull();
});
