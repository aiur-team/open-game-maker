import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { EditorSubcategory } from '@ogm/contracts/browser';

import type { AssetBrowser } from '../../../components/asset-browser/AssetBrowser';
import { arenaCategories, asset, openEditor, stubAssets } from './place.testing';

vi.mock('../../energy/api', () => ({ useEnergy: () => ({ data: undefined }) }));
vi.mock('../../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'creator' } }, isPending: false }),
}));
const browser = vi.hoisted(() => ({ props: undefined as unknown }));
vi.mock('../../../components/asset-browser/AssetBrowser', () => ({
  AssetBrowser: (props: unknown) => ((browser.props = props), null),
}));

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const orc = asset('t1:dungeon/orc@1', 'Orc');
const bat = asset('t1:dungeon/bat@1', 'Bat');
const ghost = asset('t1:elsewhere/ghost@1', 'Ghost');
const card = (name: string) => screen.getByRole('button', { name });
const names = () =>
  [...document.querySelectorAll('.tiles .ab-asset')].map((element) => element.getAttribute('aria-label'));
const type = (value: string) => fireEvent.change(screen.getByRole('textbox'), { target: { value } });

describe('the cards', () => {
  it('are the game’s own things, then what it approved, then the way to the rest', async () => {
    const requests = stubAssets({ assets: [orc, bat], approved: [orc.id], approvedPacks: ['dungeon'] });
    openEditor();
    expect(names()).toEqual(['Scout', 'Chief', 'More from the catalogue']);
    await screen.findByRole('button', { name: 'Orc' });
    expect(names()).toEqual(['Scout', 'Chief', 'Orc', 'Bat', 'More from the catalogue']);
    expect(requests).toContainEqual(
      expect.objectContaining({
        path: ['visual', 'lowpoly', 'kenney', 'monsters'],
        use: 'in-game',
        allowed: { ids: [orc.id], packs: ['dungeon'], excluded: [] },
      }),
    );
  });

  it('never show an asset outside the game’s scope, approved or searched for', async () => {
    const requests = stubAssets({
      // As if the catalogue ignored what it was asked for.
      assets: [orc, ghost],
      approved: [orc.id, ghost.id],
      approvedPacks: ['elsewhere'],
      scope: ['dungeon'],
    });
    openEditor();
    await screen.findByRole('button', { name: 'Orc' });
    expect(screen.queryByRole('button', { name: 'Ghost' })).toBeNull();

    fireEvent.click(card('Search assets'));
    type('ghost');
    await waitFor(() => expect(requests.at(-1)).toMatchObject({ q: 'ghost' }));
    await act(async () => {});
    expect(screen.queryByRole('button', { name: 'Ghost' })).toBeNull();
    for (const { allowed } of requests.filter(({ use }) => use === 'in-game'))
      expect(allowed).toEqual({ ids: [orc.id], packs: [], excluded: [] });
  });

  it('show only the game’s own things while it is not known what is approved, with a retry', async () => {
    const answers = { assets: [orc], approved: [orc.id], failing: ['/scope'] };
    const requests = stubAssets(answers);
    openEditor();
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load game assets.');
    expect(names()).toEqual(['Scout', 'Chief', 'More from the catalogue']);
    expect(requests.filter(({ use }) => use === 'in-game')).toEqual([]);
    answers.failing = [];
    fireEvent.click(card('Retry'));
    expect(await screen.findByRole('button', { name: 'Orc' })).toBeVisible();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('say nothing of that in a chip that asks for no approved asset', async () => {
    stubAssets({ failing: ['/scope'] });
    openEditor();
    await screen.findByRole('alert');
    fireEvent.click(card('Props'));
    expect(names()).toEqual(['Crate']);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('ask nothing of the catalogue when nothing in scope is approved', async () => {
    const requests = stubAssets({ assets: [ghost], approved: [ghost.id], scope: ['dungeon'] });
    openEditor();
    await waitFor(() => expect(screen.queryByRole('status', { name: 'Loading assets' })).toBeNull());
    expect(names()).toEqual(['Scout', 'Chief', 'More from the catalogue']);
    expect(requests.filter(({ use }) => use === 'in-game')).toEqual([]);
  });

  it('picture the game’s own things with their catalogue cards, and those with none by the chip’s icon', async () => {
    const scout = asset('t1:dungeon/scout@1', 'Goblin scout', { kind: 'model' });
    stubAssets({ assets: [scout, orc], approved: [scout.id, orc.id] });
    openEditor();
    await waitFor(() =>
      expect(card('Scout').querySelector('img')).toHaveAttribute('src', expect.stringMatching(/scout/)),
    );
    expect(card('Scout').querySelector('img')).toHaveClass('mdl');
    expect(card('Chief').querySelector('.more svg')).not.toBeNull();
    // The approved asset that pictures the Scout has no second card.
    await waitFor(() => expect(names()).toEqual(['Scout', 'Chief', 'Orc', 'More from the catalogue']));
    expect(card('Orc').querySelector('img')).toHaveClass('px');
    fireEvent.error(card('Orc').querySelector('img')!);
    expect(card('Orc').querySelector('.more svg')).not.toBeNull();
  });

  it('are three to a row beside the game and four in the drawer', () => {
    stubAssets();
    openEditor({ size: 'desktop' });
    expect(document.querySelector('.tiles')).toHaveClass('grid3');
    cleanup();
    openEditor({ size: 'portrait' });
    expect(document.querySelector('.tiles')).toHaveClass('tray');
  });
});

it('shows approved effects among the cards, which have a category of their own', async () => {
  const boom = asset('t1:dungeon/boom@1', 'Boom', { kind: 'effect' });
  const library = asset('t1:dungeon/library@1', 'Library', { kind: 'tool' });
  const requests = stubAssets({
    assets: ({ path }) => ((path as string[])[0] === 'vfx' ? [boom, library] : [orc]),
    approved: [orc.id, boom.id, library.id],
  });
  const [arena] = arenaCategories;
  const chip = { id: 'all', label: 'All', kind: 'assets', items: [], catalogue: {} } satisfies EditorSubcategory;
  openEditor({ categories: [{ ...arena!, subcategories: [chip] }] });
  expect(await screen.findByRole('button', { name: 'Boom' })).toBeVisible();
  expect(names()).toEqual(['Orc', 'Boom', 'More from the catalogue']);
  expect(requests.filter(({ use }) => use === 'in-game').map(({ path }) => path)).toEqual([['visual'], ['vfx']]);
});

describe('the cards of files the game made itself', () => {
  const picturing = (kind: string, id: string) => asset(`t1:dungeon/${id}@1`, id, { kind });
  const [moves, lava, axe] = [picturing('animation', 'moves'), picturing('texture', 'lava'), 't1:dungeon/axe@1'];
  /** The catalogue knows only its own assets: nothing of an id that is only in the game's lock file. */
  const catalogue = [orc, bat, moves, lava, asset(axe, 'Axe', { previews: {} })];
  const known = ({ allowed }: Record<string, unknown>) =>
    catalogue.filter(({ id }) => (allowed as { ids: string[] }).ids.includes(id));
  const open = (...items: { id: string; asset?: string; thumbnail?: string }[]) => {
    const [arena] = arenaCategories;
    const chip = { ...arena!.subcategories[0]!, items: items.map((item) => ({ label: item.id, ...item })) };
    openEditor({ categories: [{ ...arena!, subcategories: [chip as EditorSubcategory] }] });
  };
  const picture = (name: string) => card(name).querySelector('img')?.getAttribute('src');
  const plain = { id: 'plain', asset: bat.id };

  it('show the first thing they were made from that has a picture', async () => {
    const requests = stubAssets({
      assets: known,
      approved: [orc.id],
      originals: {
        't3:cellar/model/brute': [moves.id, lava.id, axe, orc.id, bat.id],
        't3:cellar/model/pool': [moves.id, lava.id],
        't3:cellar/model/dance': [moves.id],
        't3:cellar/model/other': [bat.id],
      },
    });
    const own = ['brute', 'pool', 'dance', 'drawn'].map((id) => ({ id, asset: `t3:cellar/model/${id}` }));
    open(...own, plain);
    await waitFor(() => expect(picture('brute')).toMatch(/Orc\.webp$/));
    expect(picture('plain')).toMatch(/Bat\.webp$/);
    expect(picture('pool')).toMatch(/lava\.webp$/);
    // One made only from a clip, or from nothing the catalogue knows, keeps the chip's icon.
    for (const name of ['dance', 'drawn']) expect(card(name).querySelector('.more svg')).not.toBeNull();
    // The orc can still be placed as it is, and the catalogue is asked what may be placed as before.
    expect(names()).toEqual([...own.map(({ id }) => id), 'plain', 'Orc', 'More from the catalogue']);
    for (const { allowed } of requests.filter(({ use }) => use === 'in-game'))
      expect(allowed).toEqual({ ids: [orc.id], packs: [], excluded: [] });
  });

  it('take no other card’s picture away when what they were made from does not load', async () => {
    stubAssets({ assets: known, failing: ['/editor/originals'] });
    open({ id: 'brute', asset: 't3:cellar/model/brute' }, plain);
    await waitFor(() => expect(picture('plain')).toMatch(/Bat\.webp$/));
    expect(card('brute').querySelector('.more svg')).not.toBeNull();
  });

  it('are not looked up for a game that has none', async () => {
    stubAssets({ assets: known, originals: {} });
    open(plain);
    await waitFor(() => expect(picture('plain')).toMatch(/Bat\.webp$/));
    const asked = vi.mocked(fetch).mock.calls.map(([url]) => String(url));
    expect(asked.filter((url) => url.endsWith('/editor/originals'))).toEqual([]);
  });

  it('show their own picture where the game gives one', async () => {
    const requests = stubAssets({
      assets: known,
      approved: [orc.id],
      originals: { 't3:cellar/model/orc': [orc.id] },
    });
    const [scout, chief] = ['/media/scout.webp', '/media/chief.webp'];
    open(
      { id: 'scout', asset: 't3:cellar/model/orc', thumbnail: scout },
      { id: 'chief', asset: 't3:cellar/model/orc', thumbnail: chief },
    );
    expect([picture('scout'), picture('chief')]).toEqual([scout, chief]);
    // The catalogue is asked only for what may be placed from it.
    expect(await screen.findByRole('button', { name: 'Orc' })).toBeVisible();
    expect(requests.every(({ use }) => use === 'in-game')).toBe(true);
    fireEvent.error(card('chief').querySelector('img')!);
    expect(card('chief').querySelector('.more svg')).not.toBeNull();
    expect(picture('scout')).toBe(scout);
  });
});

describe('finding a card', () => {
  it('searches the game’s own things and the catalogue together', async () => {
    const requests = stubAssets({
      assets: ({ q }) => (q ? [] : [orc]),
      approved: [orc.id],
    });
    openEditor();
    await screen.findByRole('button', { name: 'Orc' });
    fireEvent.click(card('Search assets'));
    expect(screen.getByRole('textbox')).toHaveFocus();
    type('chi');
    await waitFor(() => expect(names()).toEqual(['Chief', 'More from the catalogue']));
    expect(requests.at(-1)).toMatchObject({ q: 'chi' });
    type('zz');
    expect(await screen.findByText('No assets found.')).toBeVisible();
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' });
    expect(screen.queryByRole('textbox')).toBeNull();
    await waitFor(() => expect(names()).toEqual(['Scout', 'Chief', 'Orc', 'More from the catalogue']));
  });

  it('finds the game’s own thing by what the catalogue knows of its picture', async () => {
    const scout = asset('t1:dungeon/scout@1', 'Goblin');
    const requests = stubAssets({ assets: [scout], approved: [scout.id] });
    openEditor();
    fireEvent.click(card('Search assets'));
    type('goblin');
    await waitFor(() => expect(requests.at(-1)).toMatchObject({ q: 'goblin' }));
    await waitFor(() => expect(names()).toEqual(['Scout', 'More from the catalogue']));
  });

  it('asks in parts when more packs are approved than one request takes', async () => {
    const packs = Array.from({ length: 101 }, (_, index) => `pack-${100 + index}`);
    const rat = asset('t1:pack-200/rat@1', 'Rat');
    type Allowed = { ids: string[]; packs: string[] };
    const requests = stubAssets({
      assets: ({ allowed }) => ((allowed as Allowed).packs.includes('pack-200') ? [rat] : [orc]),
      approved: [orc.id],
      approvedPacks: packs,
      scope: ['dungeon', ...packs],
    });
    openEditor();
    expect(await screen.findByRole('button', { name: 'Rat' })).toBeVisible();
    expect(names()).toEqual(['Scout', 'Chief', 'Orc', 'Rat', 'More from the catalogue']);
    const allowed = requests.flatMap(({ use, allowed }) => (use === 'in-game' ? [allowed as Allowed] : []));
    expect(allowed.map(({ ids, packs }) => [ids.length, packs.length])).toEqual([
      [1, 100],
      [0, 1],
    ]);
  });

  it('loads the next page when the end of the cards comes into sight', async () => {
    let seen: (entries: { isIntersecting: boolean }[]) => void = () => {};
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: typeof seen) {
          seen = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    stubAssets({ assets: ({ cursor }) => (cursor ? [bat] : [orc]), approvedPacks: ['dungeon'], nextCursor: 'next' });
    openEditor();
    await screen.findByRole('button', { name: 'Orc' });
    expect(screen.queryByRole('button', { name: 'Bat' })).toBeNull();
    act(() => seen([{ isIntersecting: true }]));
    expect(await screen.findByRole('button', { name: 'Bat' })).toBeVisible();
  });
});

describe('a pressed card', () => {
  it('is picked for the arena, by its own id or by its chip’s and its asset', async () => {
    stubAssets({ assets: [orc], approved: [orc.id] });
    const { arena } = openEditor();
    fireEvent.click(card('Scout'));
    expect(card('Scout')).toHaveAttribute('aria-pressed', 'true');
    expect(arena()).toMatchObject({ active: true, selected: 'scout' });

    fireEvent.click(await screen.findByRole('button', { name: 'Orc' }));
    expect(card('Scout')).toHaveAttribute('aria-pressed', 'false');
    expect(card('Orc')).toHaveAttribute('aria-pressed', 'true');
    expect(arena().selected).toBe('monsters');

    fireEvent.click(card('Orc'));
    expect(card('Orc')).toHaveAttribute('aria-pressed', 'false');
    expect(arena()).toMatchObject({ active: true, selected: undefined });
  });

  it.each([
    ['another chip', 'Props'],
    ['a chip without cards', 'Rules'],
    ['the settings', 'Settings'],
  ])('is put down when the panel goes to %s', (_place, name) => {
    stubAssets();
    const rules = { id: 'rules', label: 'Rules', kind: 'controls' as const, controls: [] };
    const [category] = arenaCategories;
    const subcategories = [...category!.subcategories, rules];
    const { arena } = openEditor({ categories: [{ ...category!, subcategories }] });
    fireEvent.click(card('Scout'));
    expect(arena().selected).toBe('scout');
    fireEvent.click(card(name));
    expect(arena()).toMatchObject({ active: true, selected: undefined });
  });

  it('stays in hand while the drawer is folded', () => {
    stubAssets();
    const { arena } = openEditor({ size: 'portrait' });
    fireEvent.click(card('Scout'));
    fireEvent.click(card('Collapse the panel'));
    expect(screen.queryByRole('button', { name: 'Scout' })).toBeNull();
    expect(arena().selected).toBe('scout');
  });

  it('stays in hand when the game’s manifest is read again', () => {
    stubAssets();
    const { arena, reread } = openEditor();
    fireEvent.click(card('Scout'));
    reread();
    expect(card('Scout')).toHaveAttribute('aria-pressed', 'true');
    expect(arena().selected).toBe('scout');
  });

  it('cannot be picked where nothing can be placed', () => {
    stubAssets();
    openEditor({ session: { readOnly: true } });
    expect(card('Scout')).toBeDisabled();
    expect(card('More from the catalogue')).toBeEnabled();
  });

  it('offers to go to the chat, by its catalogue id or by where the game declares it', async () => {
    stubAssets({ assets: [orc], approved: [orc.id] });
    const onAttachAssets = vi.fn();
    openEditor({ onAttachAssets });
    expect(screen.queryByRole('button', { name: 'Attach to the chat' })).toBeNull();
    fireEvent.click(card('Chief'));
    fireEvent.click(card('Attach to the chat'));
    expect(onAttachAssets).toHaveBeenLastCalledWith([{ id: 'arena/monsters/chief', name: 'Chief' }]);
    // Its picture does not say which thing is meant, because several can have the same one.
    fireEvent.click(card('Scout'));
    fireEvent.click(card('Attach to the chat'));
    expect(onAttachAssets).toHaveBeenLastCalledWith([expect.objectContaining({ id: 'arena/monsters/scout' })]);
    fireEvent.click(await screen.findByRole('button', { name: 'Orc' }));
    fireEvent.click(card('Attach to the chat'));
    expect(onAttachAssets).toHaveBeenLastCalledWith([expect.objectContaining({ id: orc.id, name: 'Orc' })]);
  });
});

describe('More from the catalogue', () => {
  const props = () => browser.props as ComponentProps<typeof AssetBrowser>;

  it('opens the shared browser at the chip’s place, on the packs in the game’s scope', async () => {
    stubAssets({ scope: ['dungeon', 'forest'] });
    openEditor({ game: { id: 'game', title: 'Dusk' } });
    await waitFor(() => expect(screen.queryByRole('status', { name: 'Loading assets' })).toBeNull());
    fireEvent.click(card('More from the catalogue'));
    expect(screen.getByRole('region', { name: 'Add assets' })).toBeVisible();
    expect(props()).toMatchObject({
      surface: 'picks',
      game: { id: 'game', name: 'Dusk' },
      use: 'in-game',
      initialScope: 'all',
      initialPath: ['visual', 'lowpoly', 'kenney', 'monsters'],
      initialPacks: ['dungeon', 'forest'],
    });
    fireEvent.click(card('Back to the editor'));
    expect(screen.queryByRole('region', { name: 'Add assets' })).toBeNull();
    expect(card('More from the catalogue')).toHaveFocus();
  });

  it('stays open whatever is dragged in it, although the drawer around its card folds with a swipe', () => {
    stubAssets();
    openEditor({ size: 'portrait' });
    fireEvent.click(card('More from the catalogue'));
    const sheet = screen.getByRole('region', { name: 'Add assets' });
    fireEvent.pointerDown(sheet, { clientX: 100, clientY: 300 });
    fireEvent.pointerUp(sheet, { clientX: 100, clientY: 400 });
    expect(sheet).toBeVisible();
  });

  it('attaches what is chosen there and closes', async () => {
    stubAssets();
    const onAttachAssets = vi.fn();
    openEditor({ onAttachAssets });
    fireEvent.click(card('More from the catalogue'));
    act(() => props().onAttach?.([{ id: ghost.id, name: 'Ghost' }]));
    expect(onAttachAssets).toHaveBeenCalledWith([{ id: ghost.id, name: 'Ghost' }]);
    expect(screen.queryByRole('region', { name: 'Add assets' })).toBeNull();
  });

  it('is only there for a chip with a catalogue', () => {
    stubAssets();
    openEditor({
      categories: [{ ...arenaCategories[0]!, subcategories: arenaCategories[0]!.subcategories.slice(1) }],
    });
    expect(names()).toEqual(['Crate']);
    expect(within(document.body).queryByRole('button', { name: 'More from the catalogue' })).toBeNull();
  });
});
