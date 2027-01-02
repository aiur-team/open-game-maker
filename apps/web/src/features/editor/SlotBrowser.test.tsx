import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { AnimationPreview } from '../../components/glass';
import type { Asset } from '../../routes/catalogue/api';
import type { ControlContext } from './control-context';
import { SlotBrowser } from './SlotBrowser';
import { SlotClips } from './SlotClips';

type Stage = Parameters<typeof AnimationPreview>[0];
const stage = vi.hoisted(() => vi.fn<(props: Stage) => void>());

vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'creator' } } }) }));
/* There is no WebGL here. */
vi.mock('../../components/glass/catalogue/AnimationPreview', () => ({
  AnimationPreview: (props: Stage) => {
    stage(props);
    return props.clips.map(({ name, note }, index) => (
      <button key={name} type="button" onClick={() => props.onClipSelect?.(index)}>
        {[name, note].filter(Boolean).join(' ')}
      </button>
    ));
  },
}));

const media = (id: string) => `/api/catalog/assets/${id}/media/source`;
const asset = (id: string, clips: string[], more: Partial<Asset> = {}) =>
  ({
    id,
    title: id,
    kind: 'animation',
    targetRigId: 'rig:hero',
    pack: { id: 'moves', title: 'Moves' },
    license: 'CC0-1.0',
    rights: { uses: ['in-game'], attribution: null },
    previews: { source: media(id) },
    clips: clips.map((name) => ({ name, duration_s: 1 })),
    sourceResources: [{ path: `${id}.bin`, url: `${media(id)}?file=${id}.bin` }],
    usedIn: [],
    ...more,
  }) as unknown as Asset;
const character = { kind: 'model', rigId: 'rig:hero', targetRigId: undefined };
const catalogue = [
  asset('wolf', ['idle'], { ...character, rigId: 'rig:wolf' }),
  asset('squire', ['idle'], character),
  asset('knight', ['idle', 'slash'], character),
  asset('orc', ['idle', 'roar', 'slash'], character),
  asset('spells', ['cast', 'wave']),
];

const slot: ControlContext = {
  control: {
    id: 'hero.attack',
    label: 'Attack',
    scope: 'global',
    path: '/globals/hero.attack',
    widget: { kind: 'asset', assetKind: 'animation', rigId: 'rig:hero' },
    default: { id: 'knight', clip: 'idle' },
  },
  targets: 'global',
  value: { id: 'knight', clip: 'slash' },
  scopeLabel: 'Game',
};

/** What the game approved, each on its own unless a pack rule names it. */
let game: { assets: string[]; used?: string[]; packs?: string[] };
let detail: (id: string) => Response;
beforeEach(() => {
  game = { assets: ['squire', 'knight', 'orc', 'spells'] };
  detail = (id) => Response.json(catalogue.find((entry) => entry.id === id));
  const known = (ids: string[]) => catalogue.filter(({ id }) => ids.includes(id));
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/assets/allowlist'))
        return Response.json({
          assets: known(game.assets).map((entry) => ({ id: entry.id, asset: entry })),
          used: known(game.used ?? []),
          packRules: { packs: (game.packs ?? []).map((id) => ({ id })), excluded: [] },
        });
      if (url.startsWith('/api/catalog/assets/')) return detail(decodeURIComponent(url.split('/').at(-1)!));
      if (url !== '/api/catalog/browser') return Response.json({ packs: [], nodes: [] });
      const { allowed } = JSON.parse(String(init!.body)) as { allowed: { ids: string[]; packs: string[] } };
      return Response.json({
        // A list holds only the first clip of each asset.
        assets: catalogue
          .filter(({ id, pack }) => allowed.ids.includes(id) || allowed.packs.includes(pack.id))
          .map((entry) => ({ ...entry, clips: entry.clips!.slice(0, 1) })),
        ...{ trail: [], categories: [], packs: { moves: 4 }, nextCursor: null, editorFilterApplied: true },
      });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function open() {
  const onPick = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SlotBrowser slot={slot} gameId="game" onClose={vi.fn()} onPick={onPick} />
    </QueryClientProvider>,
  );
  return { onPick };
}
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
// The first list also draws the whole browser for the first time, which takes a while on a busy machine.
const select = async (name: string) =>
  fireEvent.click(await screen.findByRole('checkbox', { name: `Select ${name}, thumbs up` }, { timeout: 5_000 }));
const review = async (name: string) => {
  fireEvent.click(await screen.findByRole('button', { name: `Review ${name}, thumbs up` }, { timeout: 5_000 }));
  const dialog = within(await screen.findByRole('dialog', { name }));
  await dialog.findByRole('button', { name: /idle|cast/u });
  return dialog;
};
const use = async () => {
  await waitFor(() => expect(screen.getByRole('button', { name: 'Use for Attack' })).toBeEnabled());
  press('Use for Attack');
};

it('asks the catalogue for what fits the slot, and keeps the move that the slot plays', async () => {
  const { onPick } = open();
  await select('orc');
  await use();
  expect(onPick).toHaveBeenCalledWith([expect.objectContaining({ id: 'orc' })], { id: 'orc', clip: 'slash' });
  const [, request] = vi.mocked(fetch).mock.calls.find(([url]) => url === '/api/catalog/browser')!;
  expect(JSON.parse(String(request!.body))).toMatchObject({
    editorKind: 'animation',
    editorRig: 'rig:hero',
    path: [],
    results: true,
  });
});

it('holds one asset, with the clip that the creator chose in its window', async () => {
  const { onPick } = open();
  await select('orc');
  const window = await review('spells');
  expect(window.getAllByRole('button').slice(0, 2)).toEqual([
    window.getByRole('button', { name: 'cast' }),
    window.getByRole('button', { name: 'wave' }),
  ]);
  fireEvent.click(window.getByRole('button', { name: 'wave' }));
  fireEvent.click(window.getByRole('button', { name: 'Done' }));
  expect(screen.getByRole('checkbox', { name: 'Select spells, thumbs up' })).toHaveAttribute('aria-checked', 'true');
  expect(screen.getByRole('checkbox', { name: 'Select orc, thumbs up' })).toHaveAttribute('aria-checked', 'false');
  // The window opens on that clip the next time.
  const again = await review('spells');
  expect(again.getAllByRole('button')[0]).toHaveTextContent('wave');
  fireEvent.click(again.getByRole('button', { name: 'Done' }));
  await use();
  expect(onPick).toHaveBeenCalledWith([expect.anything()], { id: 'spells', clip: 'wave' });
});

it.each([
  ['the character that the game ships', 'knight', ['wolf', 'squire', 'orc', 'spells'], ['knight']],
  ['one that has the same bones', 'squire', ['wolf', 'squire', 'spells'], []],
])('moves an asset on %s', async (_, character, assets, used) => {
  game = { assets, used };
  open();
  await review('spells');
  expect(stage.mock.lastCall![0]).toMatchObject({
    source: media('spells'),
    resources: [{ path: 'spells.bin' }],
    defaultRigSource: media(character),
    rigResources: [{ path: `${character}.bin` }],
  });
});

it('does not start the moving asset over when nothing it shows has changed', async () => {
  const client = new QueryClient();
  const clips = () => (
    <QueryClientProvider client={client}>
      <SlotClips gameId="game" slot={{ ...slot }} assetId="orc" onChoose={vi.fn()} />
    </QueryClientProvider>
  );
  const { rerender } = render(clips());
  await screen.findByRole('button', { name: 'slash' });
  const before = stage.mock.lastCall![0];
  rerender(clips());
  const after = stage.mock.lastCall![0];
  expect(after).not.toBe(before);
  // The stage loads again for a new list.
  for (const list of ['clips', 'resources', 'rigResources'] as const) expect(after[list]).toBe(before[list]);
});

it('says which clip of an asset the slot plays now', async () => {
  open();
  const window = await review('knight');
  expect(window.getAllByRole('button')[0]).toHaveTextContent('slash Now');
  expect(window.getByRole('button', { name: 'idle' })).toBeVisible();
});

it('knows the clips of an asset that the game approved with its whole pack', async () => {
  game = { assets: [], packs: ['moves'] };
  const { onPick } = open();
  await select('orc');
  await use();
  expect(onPick).toHaveBeenCalledWith([expect.anything()], { id: 'orc', clip: 'slash' });
});

it('changes nothing for the clip that already plays', async () => {
  const { onPick } = open();
  await select('knight');
  await use();
  expect(await screen.findByText('Already in Attack')).toBeVisible();
  expect(onPick).not.toHaveBeenCalled();
});

it('says that the clips did not load, and tries again', async () => {
  const working = detail;
  detail = () => new Response(null, { status: 503 });
  const { onPick } = open();
  await select('orc');
  await use();
  expect(await screen.findByText('Could not load its clips. Try again.')).toBeVisible();
  expect(onPick).not.toHaveBeenCalled();
  detail = working;
  await waitFor(() => {
    press('Use for Attack');
    expect(onPick).toHaveBeenCalledWith([expect.anything()], { id: 'orc', clip: 'slash' });
  });
});
