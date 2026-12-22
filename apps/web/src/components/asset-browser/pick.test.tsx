import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import { AssetBrowser } from './AssetBrowser';

vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'creator' } }, isPending: false }),
}));

const track = (id: string, pack: string, kind = 'music') => ({
  id,
  title: id,
  kind,
  pack: { id: pack, title: `${pack} album` },
  rights: { uses: ['in-game'] },
  previews: { source: `/api/catalog/media/${id}` },
  ...(kind === 'animation' ? { targetRigId: 'humanoid', clips: ['Swing'] } : {}),
});
const catalogue = [
  track('dark-whispers', 'dungeon'),
  track('twilight-sanctuary', 'dungeon'),
  track('enemy-ahead', 'battle'),
  track('not-approved', 'battle'),
];
type Request = { allowed?: { ids: string[] }; editorKind?: string; editorRig?: string; results?: boolean };

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** A game that approved the first three tracks, and the catalogue behind it. */
function open(props: Partial<ComponentProps<typeof AssetBrowser>>, assets = catalogue) {
  const approved = new Set(assets.slice(0, 3).map(({ id }) => id));
  const browsed: Request[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const body = init?.body ? (JSON.parse(String(init.body)) as Request & { ids?: string[] }) : {};
      if (input.endsWith('/allowlist')) {
        for (const id of body.ids ?? []) approved.add(id);
        return Response.json({ assets: [...approved].map((id) => ({ id })) });
      }
      if (!input.endsWith('/browser')) return Response.json({ packs: [], nodes: [] });
      browsed.push(body);
      const category = { id: 'fantasy', label: 'Fantasy', count: assets.length, packs: 2, samples: [] };
      const found = assets.filter(({ id }) => !body.allowed || body.allowed.ids.includes(id));
      const packs: Record<string, number> = {};
      for (const { pack } of found) packs[pack.id] = (packs[pack.id] ?? 0) + 1;
      return Response.json({
        assets: body.results ? found : [],
        categories: body.results ? [] : [category],
        packs,
        trail: [],
        generation: 'one',
        nextCursor: null,
        editorFilterApplied: true,
      });
    }),
  );
  const onPick = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AssetBrowser
        surface="picks"
        game={{ id: 'game', name: 'Goblin Cellar' }}
        editorKind="music"
        initialPath={['audio', 'music']}
        pick={{ label: 'Add to Floors', onPick }}
        {...props}
      />
    </QueryClientProvider>,
  );
  const names = () => onPick.mock.calls.map(([items]) => (items as { name: string }[]).map(({ name }) => name));
  return { browsed, names };
}
const button = (name: string) => screen.getByRole('button', { name });

it('lists what the game approved by album, and adds a whole album at once', async () => {
  const { browsed, names } = open({});
  const album = await screen.findByRole('group', { name: 'dungeon album' });
  expect(within(album).getByRole('button', { name: 'Play dark-whispers' })).toBeEnabled();
  expect(screen.queryByRole('button', { name: /not-approved/u })).toBeNull();
  expect(browsed[0]).toMatchObject({
    editorKind: 'music',
    results: true,
    allowed: { ids: ['dark-whispers', 'enemy-ahead', 'twilight-sanctuary'] },
  });
  expect(screen.queryByRole('button', { name: 'Add to Floors' })).toBeNull();
  fireEvent.click(button('Select all of dungeon album'));
  await screen.findByRole('group', { name: 'Asset selection' });
  // Everything here is approved already, so there is nothing to allow.
  expect(button('Thumbs up on the selection')).toHaveAttribute('aria-pressed', 'true');
  expect(button('Thumbs down on the selection')).toBeEnabled();
  expect(screen.queryByRole('button', { name: 'Apply to the selection' })).toBeNull();
  fireEvent.click(button('Add to Floors'));
  expect(names()).toEqual([['dark-whispers', 'twilight-sanctuary']]);
});

it('adds everything the game approved with the one control that selects it all', async () => {
  const { names } = open({});
  fireEvent.click(await screen.findByRole('button', { name: 'Select all of Music' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Add to Floors' }));
  expect(names()).toEqual([['dark-whispers', 'twilight-sanctuary', 'enemy-ahead']]);
});

it('says why a selection changed nothing', async () => {
  open({ pick: { label: 'Add to Floors', onPick: () => 'Already in Floors' } });
  fireEvent.click(await screen.findByRole('button', { name: /Select enemy-ahead/u }));
  fireEvent.click(button('Add to Floors'));
  expect(await screen.findByText('Already in Floors')).toBeVisible();
});

it('takes one asset for a slot that holds one, for music as for an animation', async () => {
  const music = vi.fn();
  open({ pick: { label: 'Use for Boss floor', single: true, onPick: music } });
  fireEvent.click(await screen.findByRole('button', { name: /Select dark-whispers/u }));
  fireEvent.click(button('Select enemy-ahead'));
  expect(screen.queryByRole('button', { name: /Select all of/u })).toBeNull();
  fireEvent.click(button('Use for Boss floor'));
  expect(music.mock.calls).toEqual([[[expect.objectContaining({ id: 'enemy-ahead' })]]]);
  cleanup();

  const animation = vi.fn();
  const { browsed } = open(
    {
      editorKind: 'animation',
      editorRig: 'humanoid',
      initialPath: ['animation'],
      pick: { label: 'Use for Attack', single: true, onPick: animation },
    },
    [track('slash', 'moves', 'animation'), track('thrust', 'moves', 'animation')],
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Select slash' }));
  fireEvent.click(button('Select thrust'));
  fireEvent.click(button('Use for Attack'));
  expect(browsed[0]).toMatchObject({ editorKind: 'animation', editorRig: 'humanoid', results: true });
  expect(animation.mock.calls).toEqual([[[expect.objectContaining({ id: 'thrust' })]]]);
});

it('browses all assets by genre, and picks one only after the game allows it', async () => {
  const { browsed, names } = open({});
  await screen.findByRole('group', { name: 'dungeon album' });
  fireEvent.click(button('All assets'));
  fireEvent.click(await screen.findByRole('button', { name: 'Fantasy, 4 assets' }));
  expect(browsed.find(({ allowed }) => !allowed)?.results).toBeUndefined();
  fireEvent.click(await screen.findByRole('button', { name: /Select not-approved/u }));
  expect(button('Add to Floors')).toBeDisabled();
  // The bar has one check: it applies a thumb that was just chosen, and then fills the slot.
  fireEvent.click(button('Thumbs up on the selection'));
  expect(screen.queryByRole('button', { name: 'Add to Floors' })).toBeNull();
  fireEvent.click(button('Apply to the selection'));
  await waitFor(() => expect(button('Add to Floors')).toBeEnabled());
  expect(screen.queryByRole('button', { name: 'Apply to the selection' })).toBeNull();
  expect(button('Thumbs up on the selection')).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(button('Add to Floors'));
  expect(names()).toEqual([['not-approved']]);
});
