import { useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AssetBrowser } from './AssetBrowser';
import { branchPage } from './effects-branch';
import type { DraftRatings } from './use-asset-ratings';
import { NEW_GAME_VISUAL_KINDS, newGameVisualRoot, type StyleChoice } from '../../routes/new/catalog';

vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: null }) }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const root = ['visual', 'pixel', 'smallscaleint'];
const picture = {
  id: 'knight',
  title: 'Knight',
  kind: 'sprite',
  pack: { id: 'smallscaleint-pack', title: 'Pack' },
  license: 'CC0',
  rights: { uses: ['in-game'] },
  previews: { thumb: '/api/catalog/media/knight.png' },
  usedIn: [],
};
const category = { id: 'characters', label: 'Characters', count: 1, packs: 1, samples: [picture] };
const explosions = { ...category, id: 'explosions', label: 'Explosions' };

function mount(tile = picture) {
  const requests: { path: string[]; kinds?: string[] }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, request?: RequestInit) => {
      if (url.endsWith('/browser')) {
        const input = JSON.parse(String(request?.body)) as (typeof requests)[number];
        requests.push(input);
        const leaf = input.path.at(-1) === 'characters';
        return Response.json({
          trail: input.path.map((id) => ({ id, label: id })),
          packs: {},
          categories: leaf ? [] : [input.path[0] === 'vfx' ? explosions : category],
          assets: leaf ? [tile] : [],
          nextCursor: null,
        });
      }
      return Response.json(url.endsWith('/packs') ? { packs: [] } : []);
    }),
  );
  const rated = vi.fn();
  const detail = vi.fn();
  function Browser() {
    const [ratings, setRatings] = useState<DraftRatings>({});
    const [path, setPath] = useState<readonly string[]>([]);
    return (
      <AssetBrowser
        surface="newgame"
        use="in-game"
        rootPath={root}
        initialPath={path}
        onPathChange={setPath}
        kinds={NEW_GAME_VISUAL_KINDS}
        starterPicks
        onOpenAsset={detail}
        draft={{
          ratings,
          onRate: (items, kind, note) => {
            rated(items, kind, note);
            setRatings((current) => ({
              ...current,
              ...Object.fromEntries(
                items.map((item) => [
                  item.id,
                  { ...item, item, kind: kind ?? undefined, note, pending: false, at: 'now' },
                ]),
              ),
            }));
          },
        }}
      />
    );
  }
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Browser />
    </QueryClientProvider>,
  );
  return { requests, rated, detail };
}

it(
  'starts in the selected visual set, shows representative picks and retains category and asset votes',
  { timeout: 30_000 },
  async () => {
    const { requests, rated } = mount();
    const starting = await screen.findByRole('region', { name: 'Starting picks' }, { timeout: 5000 });
    fireEvent.click(within(starting).getByRole('checkbox', { name: 'Select Knight' }));
    fireEvent.click(screen.getByRole('button', { name: 'Thumbs up on the selection' }));
    fireEvent.click(screen.getByRole('button', { name: 'Apply to the selection' }));
    expect(screen.getByRole('status', { name: '1 thumbs up, 0 thumbs down' })).toBeVisible();
    expect(rated).toHaveBeenCalledWith([expect.objectContaining({ id: 'knight' })], 'want', undefined);
    fireEvent.click(screen.getByRole('button', { name: 'Select several' }));
    fireEvent.click(screen.getByRole('button', { name: 'Review Characters' }));
    const dialog = screen.getByRole('dialog', { name: 'Characters' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Thumbs down' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.getByRole('status', { name: '1 thumbs up, 1 thumbs down' })).toBeVisible());
    expect(rated).toHaveBeenCalledWith(
      [expect.objectContaining({ categoryPath: [...root, 'characters'] })],
      'avoid',
      undefined,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Characters, 1 assets' }));
    expect(await screen.findByRole('button', { name: 'Review Knight, thumbs up' }, { timeout: 5000 })).toBeVisible();
    fireEvent.click(
      within(screen.getByRole('navigation', { name: 'Breadcrumbs' })).getByRole('button', { name: 'Assets' }),
    );
    expect(await screen.findByRole('region', { name: 'Starting picks' }, { timeout: 5000 })).toBeVisible();
    expect(requests.length).toBeGreaterThan(1);
    expect(
      requests.every(
        ({ path, kinds }) =>
          (path[0] === 'vfx' || root.every((id, index) => path[index] === id)) &&
          JSON.stringify(kinds) === JSON.stringify(NEW_GAME_VISUAL_KINDS),
      ),
    ).toBe(true);
  },
);

it('offers effects beside the chosen look and leads back to it', { timeout: 30_000 }, async () => {
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'VFX, 1 assets' }, { timeout: 5000 }));
  expect(await screen.findByRole('button', { name: 'Explosions, 1 assets' }, { timeout: 5000 })).toBeVisible();
  const breadcrumbs = within(screen.getByRole('navigation', { name: 'Breadcrumbs' }));
  fireEvent.click(breadcrumbs.getByRole('button', { name: 'Assets' }));
  expect(await screen.findByRole('button', { name: 'Characters, 1 assets' }, { timeout: 5000 })).toBeVisible();
});

it('counts only the effects that pass the filters of the chosen look', async () => {
  const { requests } = mount();
  const filters = { packs: ['knights'], view: 'iso' as const };
  await branchPage(root, { path: root, ...filters });
  expect(requests).toContainEqual({ path: ['vfx'], ...filters });
});

it('keeps a checked asset selected when an individual review records a dislike', { timeout: 30_000 }, async () => {
  mount();
  const starting = await screen.findByRole('region', { name: 'Starting picks' }, { timeout: 5000 });
  fireEvent.click(within(starting).getByRole('checkbox', { name: 'Select Knight' }));
  expect(screen.getByRole('group', { name: 'Asset selection' })).toBeVisible();
  fireEvent.click(within(starting).getByRole('button', { name: 'Review Knight' }));
  const dialog = screen.getByRole('dialog', { name: 'Knight' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Thumbs down' }));
  fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.getByRole('group', { name: 'Asset selection' })).toBeVisible();
  const selection = within(starting).getByRole('checkbox', { name: 'Select Knight, thumbs down' });
  expect(selection).toHaveAttribute('aria-checked', 'true');
  expect(within(starting).getByRole('button', { name: 'Review Knight, thumbs down' })).toBeVisible();
});

it('uses the exact selected set path and leaves an unchosen look at the visual root', () => {
  const look: StyleChoice = { id: 'smallscaleint', label: 'SSI', familyId: 'isometric-2d', views: [], packs: [] };
  expect(newGameVisualRoot(look)).toEqual(root);
  expect(newGameVisualRoot({ ...look, id: 'leartes-stylized', familyId: 'stylized-3d' })).toEqual([
    'visual',
    'hd',
    'leartes-stylized',
  ]);
  expect(newGameVisualRoot()).toEqual(['visual']);
  expect(NEW_GAME_VISUAL_KINDS).not.toContain('animation');
  expect(NEW_GAME_VISUAL_KINDS).not.toContain('map');
});

it.each([
  [picture, 0],
  [{ ...picture, previews: { ...picture.previews, sheet: '/api/catalog/media/knight-walk.png' } }, 1],
  [{ ...picture, kind: 'model' }, 1],
])('offers Details only for an asset that plays or turns on its page', { timeout: 30_000 }, async (asset, count) => {
  mount(asset);
  fireEvent.click(await screen.findByRole('button', { name: 'Characters, 1 assets' }, { timeout: 5000 }));
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Starting picks' })).toBeNull());
  fireEvent.click(await screen.findByRole('button', { name: 'Review Knight' }, { timeout: 5000 }));
  const dialog = within(screen.getByRole('dialog', { name: 'Knight' }));
  expect(dialog.getByRole('button', { name: 'Full screen, Knight' })).toBeVisible();
  expect(dialog.queryAllByRole('button', { name: 'Details' })).toHaveLength(count);
});
