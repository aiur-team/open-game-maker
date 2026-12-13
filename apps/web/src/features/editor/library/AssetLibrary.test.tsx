import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { MemoryRouter } from 'react-router';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

import type { EditorLibrary, GameManifest } from '@ogm/contracts/browser';

const api = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/api/client', () => ({ api }));

import { AssetLibrary, type PlacePoint } from './AssetLibrary';
import { EditorAssetStrip } from './EditorAssetStrip';

const fences = Array.from({ length: 400 }, (_, n) => ({
  id: `t1:rural/tiles/fence-${n}@1`,
  label: `Fence ${n}`,
  group: 'fences',
  tag: 'Fence',
  pack: 'rural',
}));
const library: EditorLibrary = {
  set: 'smallscaleint',
  groups: [
    { id: 'fences', label: 'Fences' },
    { id: 'nature', label: 'Nature' },
  ],
  packs: [
    { id: 'fantasy', label: 'Fantasy' },
    { id: 'rural', label: 'Zombie Rural' },
  ],
  items: [
    ...fences,
    { id: 't1:rural/tiles/tree-a1@1', label: 'Tree A1', group: 'nature', tag: 'Tree', pack: 'rural', tags: ['forest'] },
    {
      id: 't1:fantasy/tiles/pine-a1@1',
      label: 'Pine A1',
      group: 'nature',
      tag: 'Pine',
      pack: 'fantasy',
      tags: ['forest', 'medieval'],
    },
  ],
};

/* jsdom lays nothing out: give the grid a phone-sized viewport and the game a box. */
const box = (left: number, top: number, width: number, height: number) =>
  ({ left, top, right: left + width, bottom: top + height, width, height, x: left, y: top }) as DOMRect;
const sizes = { clientWidth: 366, clientHeight: 300 };
beforeAll(() => {
  for (const [key, value] of Object.entries(sizes))
    Object.defineProperty(HTMLElement.prototype, key, { configurable: true, get: () => value });
});
afterAll(() => {
  for (const key of Object.keys(sizes)) delete (HTMLElement.prototype as unknown as Record<string, unknown>)[key];
});
beforeEach(() => {
  api.mockReset();
  api.mockResolvedValue(library);
});
afterEach(cleanup);

/** `null`: the page has no editor to place into yet (no `onPlace`). */
async function renderLibrary(onPlace: Mock<(asset: string, point: PlacePoint) => void> | null = vi.fn(), sheet = true) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <div className="game-stage">
        <div className="game-frame" />
        <AssetLibrary gameId="dusk-helm" onPlace={onPlace ?? undefined} />
      </div>
    </QueryClientProvider>,
  );
  if (sheet) await screen.findByRole('region', { name: 'Library' });
  await act(async () => {});
  document.querySelector('.game-frame')!.getBoundingClientRect = () => box(0, 0, 390, 844);
  return onPlace;
}

const item = (name: string) => screen.getByRole('button', { name });

function renderAssetPicks(palette: GameManifest['palette']) {
  const pickPrefab = vi.fn();
  function Strip() {
    const [query, setQuery] = useState<string | null>(null);
    return (
      <EditorAssetStrip
        gameId="dusk-helm"
        scenesVisible={false}
        assetsReady
        palette={palette}
        onPickPrefab={pickPrefab}
        picksQuery={query}
        onOpenPicks={setQuery}
        onClosePicks={() => setQuery(null)}
      />
    );
  }
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <Strip />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Search assets' }));
  return { pickPrefab, dialog: within(screen.getByRole('dialog', { name: 'Map' })) };
}

/* jsdom renders of the windowed grid take seconds when the whole web suite shares the CPU. */
describe('asset library', { timeout: 15_000 }, () => {
  it("reads the game's library and stays out of the page when it has nothing to offer", async () => {
    api.mockResolvedValue({ groups: [], packs: [], items: [] });
    await renderLibrary(vi.fn(), false);
    expect(api).toHaveBeenCalledWith('/games/dusk-helm/editor/library');
    expect(screen.queryByRole('region', { name: 'Library' })).toBeNull();
  });

  it('hides itself, rather than breaking the edit page, when the answer is not a library', async () => {
    api.mockResolvedValue({ items: [{ id: 'x' }] });
    await renderLibrary(vi.fn(), false);
    expect(screen.queryByRole('region', { name: 'Library' })).toBeNull();
    expect(document.querySelector('.game-frame')).toBeTruthy();
  });

  it('finds and arms native assets from Search when the catalogue is unavailable', async () => {
    api.mockRejectedValue(new Error('editor_library_unavailable'));
    const { pickPrefab, dialog } = renderAssetPicks({
      categories: [{ id: 'props', label: 'Props', kind: 'items' }],
      items: [
        { prefab: 'torch', label: 'Torch', category: 'props', thumbnail: '/torch.png' },
        { prefab: 'bench', label: 'Bench', category: 'props' },
      ],
    });
    const torch = await dialog.findByRole('button', { name: 'Torch' });
    await waitFor(() => expect(torch.querySelector('img')).toHaveAttribute('src', '/torch.png'));
    expect(dialog.getByRole('button', { name: 'Bench' })).toBeInTheDocument();
    fireEvent.change(dialog.getByRole('searchbox'), { target: { value: 'tor' } });
    expect(dialog.queryByRole('button', { name: 'Bench' })).not.toBeInTheDocument();

    fireEvent.click(torch, { detail: 1 });
    expect(pickPrefab).toHaveBeenCalledExactlyOnceWith('torch');
    expect(screen.queryByRole('dialog', { name: 'Map' })).not.toBeInTheDocument();
  });

  it('searches and arms native prefabs alongside a populated catalogue', async () => {
    const fence = fences[0]!;
    api.mockResolvedValue({ ...library, items: [fence, library.items.at(-1)!] });
    const { pickPrefab, dialog } = renderAssetPicks({
      categories: [{ id: 'props', label: 'Props', kind: 'items' }],
      items: [
        { prefab: 'fence', label: 'Wattle barrier', category: 'props', assetId: fence.id },
        { prefab: 'bench', label: 'Bench', category: 'props' },
      ],
    });

    const pine = await dialog.findByRole('button', { name: 'Pine A1' });
    fireEvent.click(pine);
    expect(pine).toHaveAttribute('aria-pressed', 'true');
    expect(pickPrefab).not.toHaveBeenCalled();

    expect(dialog.queryByRole('button', { name: fence.label })).not.toBeInTheDocument();
    fireEvent.change(dialog.getByRole('searchbox'), { target: { value: 'fen 0' } });
    const linked = dialog.getByRole('button', { name: 'Wattle barrier' });
    expect(linked.querySelector('img')).toHaveAttribute(
      'src',
      `/api/v1/games/dusk-helm/editor/library/thumb?card=${encodeURIComponent(fence.id)}`,
    );
    fireEvent.click(linked);
    expect(pickPrefab).toHaveBeenNthCalledWith(1, 'fence');

    fireEvent.click(screen.getByRole('button', { name: 'Search assets' }));
    const reopened = within(screen.getByRole('dialog', { name: 'Map' }));
    fireEvent.change(reopened.getByRole('searchbox'), { target: { value: 'ben' } });
    expect(reopened.queryByRole('button', { name: 'Pine A1' })).not.toBeInTheDocument();
    fireEvent.click(reopened.getByRole('button', { name: 'Bench' }));
    expect(pickPrefab).toHaveBeenNthCalledWith(2, 'bench');
  });

  it('clears a selected kind when the catalogue moves its last native result', async () => {
    let resolveCatalogue!: (value: EditorLibrary) => void;
    api.mockReturnValue(
      new Promise<EditorLibrary>((resolve) => {
        resolveCatalogue = resolve;
      }),
    );
    const fence = fences[0]!;
    const { dialog, pickPrefab } = renderAssetPicks({
      categories: [{ id: 'props', label: 'Props', kind: 'items' }],
      items: [{ prefab: 'fence', label: 'Wattle barrier', category: 'props', assetId: fence.id }],
    });
    fireEvent.change(dialog.getByRole('searchbox'), { target: { value: 'Wattle' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Props' }));
    expect(dialog.getByRole('button', { name: 'Props', pressed: true })).toBeInTheDocument();

    await act(async () => {
      resolveCatalogue({ groups: [{ id: 'fences', label: 'Fences' }], packs: library.packs, items: [fence] });
    });

    const fencesKind = await dialog.findByRole('button', { name: 'Fences' });
    expect(dialog.queryByRole('button', { name: 'Props' })).not.toBeInTheDocument();
    expect(dialog.getByRole('searchbox')).toHaveValue('Wattle');
    expect(dialog.getByRole('button', { name: 'Wattle barrier' })).toBeInTheDocument();
    fireEvent.click(fencesKind);
    fireEvent.click(dialog.getByRole('button', { name: 'Wattle barrier' }));
    expect(pickPrefab).toHaveBeenCalledExactlyOnceWith('fence');
  });

  it('narrows to fences with one tap on the closed sheet, and shows only the rows in view', async () => {
    await renderLibrary();
    expect(screen.getByText('402')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Fence 0' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Fences' }));

    expect(screen.getByRole('button', { name: 'Fences' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('400')).toBeTruthy();
    expect(item('Fence 0')).toBeTruthy();
    /* 400 fences, 4 a row: a phone screenful plus overscan is in the page, never all of them. */
    expect(document.querySelectorAll('.asset-library-item').length).toBeLessThan(60);
    expect(screen.queryByRole('button', { name: 'Tree A1' })).toBeNull();
    expect(item('Fence 0').querySelector('img')!.getAttribute('src')).toBe(
      `/api/v1/games/dusk-helm/editor/library/thumb?card=${encodeURIComponent('t1:rural/tiles/fence-0@1')}`,
    );
  });

  it('on a phone, a tap arms a piece and tucks the sheet away; the next tap on the game places it there', async () => {
    const onPlace = await renderLibrary();
    fireEvent.click(screen.getByRole('button', { name: 'Fences' }));

    fireEvent.pointerDown(item('Fence 3'), { pointerId: 1, pointerType: 'touch', button: 0 });
    fireEvent.pointerUp(item('Fence 3'), { pointerId: 1, pointerType: 'touch', button: 0 });

    expect(screen.getByRole('button', { name: 'Library' }).getAttribute('aria-expanded')).toBe('false');
    const target = screen.getByRole('button', { name: 'Place Fence 3' });
    /* The arming tap's own click lands on the new target; it must not place a piece where the tile was. */
    fireEvent.click(target, { detail: 1, clientX: 60, clientY: 600 });
    expect(onPlace).not.toHaveBeenCalled();

    fireEvent.pointerDown(target, { pointerId: 2, pointerType: 'touch', button: 0 });
    fireEvent.click(target, { detail: 1, clientX: 120, clientY: 200 });
    expect(onPlace).toHaveBeenCalledWith('t1:rural/tiles/fence-3@1', { clientX: 120, clientY: 200 });
  });

  it('disarms with Escape or a second tap on the piece', async () => {
    await renderLibrary();
    fireEvent.click(screen.getByRole('button', { name: 'Fences' }));
    const tapPiece = () => {
      fireEvent.pointerDown(item('Fence 3'), { pointerId: 1, pointerType: 'mouse', button: 0 });
      fireEvent.pointerUp(item('Fence 3'), { pointerId: 1, pointerType: 'mouse', button: 0 });
    };
    tapPiece();
    expect(screen.getByRole('button', { name: 'Place Fence 3' })).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('button', { name: 'Place Fence 3' })).toBeNull();

    tapPiece();
    tapPiece();
    expect(screen.queryByRole('button', { name: 'Place Fence 3' })).toBeNull();
  });

  it('never covers the game with a place target while the page has no editor to place into', async () => {
    await renderLibrary(null);
    fireEvent.click(screen.getByRole('button', { name: 'Fences' }));
    fireEvent.pointerDown(item('Fence 3'), { pointerId: 1, pointerType: 'touch', button: 0 });
    fireEvent.pointerUp(item('Fence 3'), { pointerId: 1, pointerType: 'touch', button: 0 });

    expect(item('Fence 3').getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByRole('button', { name: /^Place / })).toBeNull();
    expect(screen.getByRole('button', { name: 'Library' }).getAttribute('aria-expanded')).toBe('true');
  });

  it('brings later rows into the page as the grid scrolls', async () => {
    await renderLibrary();
    fireEvent.click(screen.getByRole('button', { name: 'Fences' }));
    const grid = document.querySelector<HTMLElement>('.asset-library-grid')!;
    grid.scrollTop = 4000;
    fireEvent.scroll(grid);

    expect(screen.queryByRole('button', { name: 'Fence 0' })).toBeNull();
    const shown = [...document.querySelectorAll('.asset-library-item')].map((node) => node.getAttribute('aria-label'));
    expect(shown.length).toBeLessThan(60);
    expect(shown.some((label) => Number(label!.split(' ')[1]) > 100)).toBe(true);
    /* Mid-fling, rows not seen before ask for no pictures; they load once the grid stops. */
    const late = document.querySelector('.asset-library-item:last-child img')!;
    expect(late.getAttribute('src')).toBeNull();
    await waitFor(() => expect(late.getAttribute('src')).toMatch(/\/thumb\?card=/));
  });

  it('with a mouse, dragging a piece onto the game places it where it is let go, but not when let go on the sheet', async () => {
    const onPlace = await renderLibrary();
    fireEvent.click(screen.getByRole('button', { name: 'Fences' }));
    document.querySelector('.asset-library')!.getBoundingClientRect = () => box(0, 500, 390, 344);
    const drag = (to: { clientX: number; clientY: number }) => {
      const piece = item('Fence 1');
      fireEvent.pointerDown(piece, { pointerId: 2, pointerType: 'mouse', button: 0, clientX: 100, clientY: 600 });
      fireEvent.pointerMove(piece, { pointerId: 2, pointerType: 'mouse', ...to });
      fireEvent.pointerUp(piece, { pointerId: 2, pointerType: 'mouse', button: 0, ...to });
    };

    drag({ clientX: 100, clientY: 700 });
    expect(onPlace).not.toHaveBeenCalled();
    expect(document.querySelector('.asset-library-ghost')).toBeNull();

    drag({ clientX: 180, clientY: 260 });
    expect(onPlace).toHaveBeenCalledWith('t1:rural/tiles/fence-1@1', { clientX: 180, clientY: 260 });
    /* A drag is not a tap: nothing stays armed. */
    expect(screen.queryByRole('button', { name: /^Place / })).toBeNull();
  });

  it('browses by set or by tags from the open sheet, and starts each view from every piece again', async () => {
    await renderLibrary();
    fireEvent.click(screen.getByRole('button', { name: 'Fences' }));
    const browseBy = screen.getByRole('group', { name: 'Browse by' });
    expect(within(browseBy).getByRole('button', { name: 'Type' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('region', { name: 'Library' })).toHaveClass('ogm-glass-pane');
    expect(screen.getByRole('searchbox', { name: 'Search' })).toHaveClass('ogm-glass-input');
    for (const chip of within(screen.getByRole('group', { name: 'Kinds' })).getAllByRole('button')) {
      expect(chip).toHaveClass('ogm-glass-button', 'ogm-toggle');
    }

    fireEvent.click(within(browseBy).getByRole('button', { name: 'Set' }));
    expect(screen.queryByRole('group', { name: 'Kinds' })).toBeNull();
    expect(screen.getByText('402')).toBeTruthy();
    fireEvent.click(within(screen.getByRole('group', { name: 'Sets' })).getByRole('button', { name: 'Fantasy' }));
    expect(screen.getByText('1')).toBeTruthy();
    expect(item('Pine A1')).toBeTruthy();

    fireEvent.click(within(browseBy).getByRole('button', { name: 'Tags' }));
    const tags = screen.getByRole('group', { name: 'Tags' });
    /* Forest is on both trees but not the fences, so it narrows; Medieval is on one tree. */
    expect(
      within(tags)
        .getAllByRole('button')
        .map((chip) => chip.textContent),
    ).toEqual(['Forest', 'Medieval']);
    fireEvent.click(within(tags).getByRole('button', { name: 'Forest' }));
    expect(screen.getByText('2')).toBeTruthy();
    expect(item('Tree A1')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Fence 0' })).toBeNull();
  });
});
