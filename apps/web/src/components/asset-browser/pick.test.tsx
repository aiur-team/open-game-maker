import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import { AssetBrowser } from './AssetBrowser';
import { cornerRole } from '../glass/asset-browser/browser.testing';
import { resetLocalReviewDrafts } from './local-reviews';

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
type Request = {
  allowed?: { ids: string[] };
  editorKind?: string;
  editorRig?: string;
  results?: boolean;
  sort?: string;
  packs?: string[];
};

afterEach(() => {
  cleanup();
  resetLocalReviewDrafts();
  vi.unstubAllGlobals();
});

/** A game that approved the first three tracks, and the catalogue behind it. `save` runs before a thumb is saved. */
function open(
  props: Partial<ComponentProps<typeof AssetBrowser>>,
  assets = catalogue,
  save: () => Promise<void> = async () => {},
  editorFilterApplied = true,
) {
  const approved = new Set(assets.slice(0, 3).map(({ id }) => id));
  const browsed: Request[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const body = init?.body ? (JSON.parse(String(init.body)) as Request & { ids?: string[] }) : {};
      if (body.ids) await save();
      if (input.endsWith('/allowlist/dislikes') || input.endsWith('/decisions')) {
        for (const id of body.ids ?? []) approved.delete(id);
        return Response.json({ ok: true });
      }
      if (input.endsWith('/allowlist')) {
        for (const id of body.ids ?? []) approved.add(id);
        return Response.json({ assets: [...approved].map((id) => ({ id })) });
      }
      if (!input.endsWith('/browser')) return Response.json({ packs: [], nodes: [] });
      browsed.push(body);
      const category = { id: 'fantasy', label: 'Fantasy', count: assets.length, packs: 2, samples: [] };
      const found = assets.filter(
        ({ id, pack }) => (body.allowed?.ids.includes(id) ?? true) && (body.packs?.includes(pack.id) ?? true),
      );
      const packs: Record<string, number> = {};
      for (const { pack } of found) packs[pack.id] = (packs[pack.id] ?? 0) + 1;
      return Response.json({
        assets: body.results ? found : [],
        categories: body.results ? [] : [category],
        packs,
        trail: [],
        generation: 'one',
        nextCursor: null,
        editorFilterApplied,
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
const button = (name: string) => screen.getByRole(cornerRole(name), { name });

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
  fireEvent.click(button('Select all of dungeon album, thumbs up'));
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
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Select all of Music' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Add to Floors' }));
  expect(names()).toEqual([['dark-whispers', 'twilight-sanctuary', 'enemy-ahead']]);
});

it('says why a selection changed nothing', async () => {
  open({ pick: { label: 'Add to Floors', onPick: () => 'Already in Floors' } });
  fireEvent.click(await screen.findByRole('checkbox', { name: /Select enemy-ahead/u }));
  fireEvent.click(button('Add to Floors'));
  expect(await screen.findByText('Already in Floors')).toBeVisible();
});

it('takes one asset for a slot that holds one, for music as for an animation', async () => {
  const music = vi.fn();
  open({ pick: { label: 'Use for Boss floor', single: true, onPick: music } });
  fireEvent.click(await screen.findByRole('checkbox', { name: /Select dark-whispers/u }));
  fireEvent.click(button('Select enemy-ahead, thumbs up'));
  expect(screen.queryByRole('checkbox', { name: /Select all of/u })).toBeNull();
  fireEvent.click(button('Use for Boss floor'));
  expect(music.mock.calls).toEqual([[[expect.objectContaining({ id: 'enemy-ahead' })]]]);
  cleanup();

  const animation = vi.fn();
  const { browsed } = open(
    {
      editorKind: 'animation',
      editorRig: 'humanoid',
      initialPath: [],
      pick: { label: 'Use for Attack', single: true, onPick: animation },
    },
    [track('slash', 'moves', 'animation'), track('thrust', 'moves', 'animation')],
  );
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Select slash, thumbs up' }));
  fireEvent.click(button('Select thrust, thumbs up'));
  fireEvent.click(button('Use for Attack'));
  expect(browsed[0]).toMatchObject({ editorKind: 'animation', editorRig: 'humanoid', results: true });
  expect(animation.mock.calls).toEqual([[[expect.objectContaining({ id: 'thrust' })]]]);
});

it('sorts and filters what fits a slot, although that list starts above every category', async () => {
  const { browsed } = open(
    { editorKind: 'animation', initialPath: [], pick: { label: 'Use for Attack', single: true, onPick: vi.fn() } },
    [track('slash', 'swords', 'animation'), track('thrust', 'spears', 'animation')],
  );
  expect(await screen.findByRole('checkbox', { name: 'Select slash, thumbs up' })).toBeVisible();
  fireEvent.click(button('Sort: pack order'));
  await waitFor(() => expect(browsed.at(-1)).toMatchObject({ sort: 'az' }));
  // The list and its filters stay while the sorted one loads.
  fireEvent.click(button('Filter'));
  const filter = within(screen.getByRole('dialog', { name: 'Filter' }));
  fireEvent.click(await filter.findByRole('checkbox', { name: 'spears' }));
  fireEvent.click(filter.getByRole('button', { name: 'Apply filters' }));
  await waitFor(() => expect(screen.queryByRole('checkbox', { name: /^Select slash/u })).toBeNull());
  expect(await screen.findByRole('checkbox', { name: 'Select thrust, thumbs up' })).toBeVisible();
});

it('offers nothing for a slot when an older API did not keep what does not fit out of the list', async () => {
  open({}, catalogue, undefined, false);
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not load the catalogue.');
  expect(button('Retry')).toBeVisible();
  expect(screen.queryByRole('checkbox')).toBeNull();
});

it('browses all assets by genre, and picks one only after the game allows it', async () => {
  const { browsed, names } = open({});
  await browseAll();
  expect(browsed.find(({ allowed }) => !allowed)?.results).toBeUndefined();
  fireEvent.click(await screen.findByRole('checkbox', { name: /Select enemy-ahead/u }));
  expect(button('Add to Floors')).toBeEnabled();
  fireEvent.click(button('Select not-approved'));
  expect(button('Add to Floors')).toBeDisabled();
  // The bar has one check: it applies a thumb that was just chosen, and then fills the slot.
  fireEvent.click(button('Thumbs up on the selection'));
  expect(screen.queryByRole('button', { name: 'Add to Floors' })).toBeNull();
  fireEvent.click(button('Apply to the selection'));
  await waitFor(() => expect(button('Add to Floors')).toBeEnabled());
  expect(screen.queryByRole('button', { name: 'Apply to the selection' })).toBeNull();
  expect(button('Thumbs up on the selection')).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(button('Add to Floors'));
  expect(names()).toEqual([['enemy-ahead', 'not-approved']]);
});

it.each([
  ['dislikes', 'Thumbs down'],
  // It is approved, so another tap on that thumb takes it back.
  ['no longer approves', 'Thumbs up'],
])('drops an asset it %s, so that asset cannot go in the slot', async (_, thumb) => {
  const { names } = open({});
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Select enemy-ahead, thumbs up' }));
  fireEvent.click(button(`${thumb} on the selection`));
  fireEvent.click(button('Apply to the selection'));
  await waitFor(() => expect(screen.queryByRole('group', { name: 'Asset selection' })).toBeNull());
  await waitFor(() => expect(screen.queryByRole('checkbox', { name: /^Select enemy-ahead/u })).toBeNull());
  expect(names()).toEqual([]);
});

/** Opens the genre folder that also holds the track this game has not approved. */
async function browseAll() {
  await screen.findByRole('group', { name: 'dungeon album' });
  fireEvent.click(button('All assets'));
  fireEvent.click(await screen.findByRole('button', { name: 'Fantasy, 4 assets' }));
}

it('keeps a thumb that changed while the one before it was being saved', async () => {
  let saved = () => {};
  const { names } = open({}, catalogue, () => new Promise((resolve) => (saved = resolve)));
  await browseAll();
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Select not-approved' }));
  fireEvent.click(button('Thumbs up on the selection'));
  fireEvent.click(button('Apply to the selection'));
  // It can only go in the slot once the game has saved that it is allowed.
  expect(button('Add to Floors')).toBeDisabled();
  fireEvent.click(button('Thumbs down on the selection'));
  saved();
  const row = button('Review not-approved, thumbs up').closest('[data-asset-state]');
  await waitFor(() => expect(row).toHaveAttribute('data-asset-state', 'allowed'));
  // The check still applies the thumb that shows; it must not turn into the one that fills the slot.
  expect(button('Apply to the selection')).toBeEnabled();
  expect(button('Thumbs down on the selection')).toHaveAttribute('aria-pressed', 'true');
  expect(screen.queryByRole('button', { name: 'Add to Floors' })).toBeNull();
  expect(names()).toEqual([]);
});

it('keeps the selection and its thumb when saving fails, so the check works again', async () => {
  const save = vi.fn(async () => {}).mockRejectedValueOnce(new TypeError('Failed to fetch'));
  open({}, catalogue, save);
  await browseAll();
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Select not-approved' }));
  fireEvent.click(button('Thumbs up on the selection'));
  fireEvent.click(button('Apply to the selection'));
  expect(await screen.findByText('Could not save reviews. Try again.')).toBeVisible();
  expect(button('Thumbs up on the selection')).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(button('Apply to the selection'));
  await waitFor(() => expect(button('Add to Floors')).toBeEnabled());
});

it('gives the check back to the slot when a thumb returns to what the game already has', async () => {
  const { names } = open({});
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Select enemy-ahead, thumbs up' }));
  fireEvent.click(button('Thumbs down on the selection'));
  expect(screen.queryByRole('button', { name: 'Add to Floors' })).toBeNull();
  fireEvent.click(button('Thumbs up on the selection'));
  fireEvent.click(button('Add to Floors'));
  expect(names()).toEqual([['enemy-ahead']]);
});

it('leaves the slot alone when the note window closes, but applies a thumb that was chosen before it', async () => {
  const { names } = open({});
  const note = () => {
    fireEvent.click(button('Add a note to the selection'));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  };
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Select dark-whispers, thumbs up' }));
  note();
  expect(names()).toEqual([]);
  expect(button('Select dark-whispers, thumbs up')).toHaveAttribute('aria-checked', 'true');

  fireEvent.click(button('Thumbs down on the selection'));
  note();
  await waitFor(() => expect(screen.queryByRole('checkbox', { name: /^Select dark-whispers/u })).toBeNull());
  expect(names()).toEqual([]);
});

it('does not carry a thumb over to the asset that takes the place of another', async () => {
  const onPick = vi.fn();
  open({ pick: { label: 'Use for Boss floor', single: true, onPick } });
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Select dark-whispers, thumbs up' }));
  fireEvent.click(button('Thumbs down on the selection'));
  fireEvent.click(button('Select enemy-ahead, thumbs up'));
  expect(button('Thumbs down on the selection')).toHaveAttribute('aria-pressed', 'false');
  fireEvent.click(button('Use for Boss floor'));
  expect(onPick.mock.calls).toEqual([[[expect.objectContaining({ id: 'enemy-ahead' })]]]);
});

it('ignores the thumbs that wait in the same game to be sent to the chat', async () => {
  open({ pick: undefined, onAttach: vi.fn() });
  await browseAll();
  fireEvent.click(await screen.findByRole('button', { name: 'Review not-approved' }));
  const dialog = screen.getByRole('dialog', { name: 'not-approved' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Thumbs up' }));
  fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
  expect(await screen.findByRole('button', { name: 'Send 1 review to the agent' })).toBeVisible();
  cleanup();

  const { names } = open({});
  await browseAll();
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Select not-approved' }));
  // The game has not allowed it yet, so the slot must still offer that.
  expect(button('Thumbs up on the selection')).toHaveAttribute('aria-pressed', 'false');
  fireEvent.click(button('Thumbs up on the selection'));
  fireEvent.click(button('Apply to the selection'));
  await waitFor(() => expect(button('Add to Floors')).toBeEnabled());
  fireEvent.click(button('Add to Floors'));
  expect(names()).toEqual([['not-approved']]);
});
