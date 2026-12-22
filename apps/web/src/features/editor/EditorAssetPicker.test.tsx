import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { ControlContext } from './Inspector';
import { EditorAssetPicker } from './EditorAssetPicker';
import { editorAssetCompatible } from './editor-asset-compatibility';

const pickerProps = vi.hoisted(() => vi.fn());
vi.mock('../../lib/api/client', () => ({
  api: vi.fn(async () => ({
    assets: [
      {
        id: 'a',
        asset: {
          id: 'a',
          title: 'Music',
          kind: 'music',
          pack: { title: 'Pack' },
          license: 'CC0',
          previews: { source: '/api/catalog/media/music' },
        },
      },
      {
        id: 'b',
        asset: {
          id: 'b',
          title: 'Effect',
          kind: 'sfx',
          pack: { title: 'Pack' },
          license: 'CC0',
          previews: { source: '/api/catalog/media/effect' },
        },
      },
    ],
  })),
}));
vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'creator' } } }) }));
vi.mock('../../components/glass', () => ({
  EditorPicker: ({
    assets,
    addDisabled,
    rigSource,
    rigResources,
  }: {
    assets: { title: string }[];
    addDisabled?: boolean;
    rigSource?: string;
    rigResources?: readonly { path: string; url: string }[];
  }) => {
    pickerProps({ assets, rigResources });
    return (
      <div>
        {assets.map((asset) => asset.title).join(', ')}
        <button disabled={addDisabled}>Add</button>
        <output aria-label="Preview rig">{rigSource}</output>
        <output aria-label="Preview rig resources">{JSON.stringify(rigResources)}</output>
      </div>
    );
  },
}));

it('previews external animation clips on the slot default model rig', async () => {
  const { api } = await import('../../lib/api/client');
  const model = (id: string) => ({
    id,
    asset: {
      id,
      title: id,
      kind: 'model',
      rigId: 'rig:hero',
      pack: { title: 'Pack' },
      license: 'CC0',
      clips: [{ name: 'idle', duration_s: 1 }],
      previews: { source: `/api/catalog/media/${id}` },
      sourceResources: [{ path: 'hero.bin', url: '/api/catalog/media/hero-file' }],
    },
  });
  vi.mocked(api).mockResolvedValueOnce({
    used: [model('hero').asset],
    assets: [
      model('other'),
      {
        id: 'animation',
        asset: {
          id: 'animation',
          title: 'Swing',
          kind: 'animation',
          targetRigId: 'rig:hero',
          clips: [{ name: 'swing', duration_s: 1 }],
          pack: { title: 'Pack' },
          license: 'CC0',
          previews: { source: '/api/catalog/media/swing' },
          sourceResources: [{ path: 'swing.bin', url: '/api/catalog/media/swing-file' }],
        },
      },
    ],
  });
  const context = {
    control: {
      id: 'hero.attack',
      label: 'Attack',
      scope: 'global',
      path: '/globals/hero.attack',
      widget: { kind: 'asset', assetKind: 'animation', rigId: 'rig:hero' },
      default: { id: 'hero', clip: 'idle' },
    },
    targets: 'global',
    value: { id: 'animation', clip: 'swing' },
    scopeLabel: 'Game',
  } as ControlContext;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const props = { gameId: 'game', context, onAdd: vi.fn(), onUndo: vi.fn(), onSwap: vi.fn() };
  const view = render(
    <QueryClientProvider client={client}>
      <EditorAssetPicker {...props} />
    </QueryClientProvider>,
  );
  expect(await screen.findByRole('status', { name: 'Preview rig' })).toHaveTextContent('/api/catalog/media/hero');
  expect(screen.getByRole('status', { name: 'Preview rig resources' })).toHaveTextContent(
    '/api/catalog/media/hero-file',
  );
  const before = pickerProps.mock.lastCall![0];
  view.rerender(
    <QueryClientProvider client={client}>
      <EditorAssetPicker {...props} addDisabled />
    </QueryClientProvider>,
  );
  const after = pickerProps.mock.lastCall![0];
  expect(after.rigResources).toBe(before.rigResources);
  expect(after.assets[1].resources).toBe(before.assets[1].resources);
});

it('forwards the editor save state to the shared picker', async () => {
  const context = {
    control: {
      id: 'scene.music',
      label: 'Music',
      scope: 'global',
      path: '/music',
      widget: { kind: 'asset', assetKind: 'music' },
      default: { id: 't3:game/music' },
    },
    targets: 'global',
    value: { id: 't3:game/music' },
    scopeLabel: 'Game',
  } as ControlContext;
  const pending = { addDisabled: true };
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <EditorAssetPicker
        gameId="game"
        context={context}
        onAdd={vi.fn()}
        onUndo={vi.fn()}
        onSwap={vi.fn()}
        {...pending}
      />
    </QueryClientProvider>,
  );
  expect(await screen.findByRole('button', { name: 'Add' })).toBeDisabled();
});

it.each([
  ['a slot with a track', { id: 't3:game/music' }],
  ['a silenced slot', null],
])('offers only allowlisted assets of the slot kind in %s', async (_, value) => {
  const context: ControlContext = {
    control: {
      id: 'scene.music',
      label: 'Music',
      scope: 'global',
      path: '/music',
      widget: { kind: 'asset', assetKind: 'music' },
      default: { id: 't3:game/music' },
    },
    targets: 'global',
    value,
    scopeLabel: 'Game',
  };
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <EditorAssetPicker gameId="game" context={context} onAdd={vi.fn()} onUndo={vi.fn()} onSwap={vi.fn()} />
    </QueryClientProvider>,
  );
  expect(await screen.findByText('Music')).toBeInTheDocument();
  expect(screen.queryByText('Effect')).toBeNull();
});

it('keeps previously allowlisted unindexed assets selectable but excludes new ones', async () => {
  const { api } = await import('../../lib/api/client');
  const asset = (id: string) => ({
    id,
    asset: {
      id,
      title: id,
      kind: 'music' as const,
      unindexed: true as const,
      pack: { title: 'Pack' },
      license: 'CC0',
      previews: { source: `/api/catalog/media/${id}` },
    },
  });
  expect(editorAssetCompatible(asset('new').asset, 'music')).toBe(false);
  vi.mocked(api).mockResolvedValueOnce({ assets: [asset('current'), asset('other')] });
  const context = {
    control: {
      id: 'scene.music',
      label: 'Music',
      scope: 'global',
      path: '/music',
      widget: { kind: 'asset', assetKind: 'music' },
      default: { id: 'current' },
    },
    targets: 'global',
    value: { id: 'current' },
    scopeLabel: 'Game',
  } as ControlContext;
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <EditorAssetPicker gameId="game" context={context} onAdd={vi.fn()} onUndo={vi.fn()} onSwap={vi.fn()} />
    </QueryClientProvider>,
  );
  expect(await screen.findByText('current, other')).toBeVisible();
});

it('offers the clips of a rigged model on the slot rig, not models on other rigs', async () => {
  const { api } = await import('../../lib/api/client');
  const model = (id: string, rigId: string, clip: string) => ({
    id,
    asset: {
      id,
      title: id,
      kind: 'model',
      rigId,
      clips: [{ name: clip, duration_s: 1 }],
      pack: { title: 'Pack' },
      license: 'CC0',
      previews: { source: `/api/catalog/media/${id}` },
    },
  });
  vi.mocked(api).mockResolvedValueOnce({
    assets: [model('hero', 'rig:hero', 'attack-melee-right'), model('other', 'rig:other', 'other-swing')],
  });
  const context: ControlContext = {
    control: {
      id: 'hero.attack',
      label: 'Attack',
      scope: 'global',
      path: '/globals/hero.attack',
      widget: { kind: 'asset', assetKind: 'animation', rigId: 'rig:hero' },
      default: { id: 'hero', clip: 'attack-melee-right' },
    },
    targets: 'global',
    value: { id: 'hero', clip: 'attack-melee-right' },
    scopeLabel: 'Game',
  };
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <EditorAssetPicker gameId="game" context={context} onAdd={vi.fn()} onUndo={vi.fn()} onSwap={vi.fn()} />
    </QueryClientProvider>,
  );
  expect(await screen.findByText('attack-melee-right')).toBeInTheDocument();
  expect(screen.queryByText(/other-swing/)).toBeNull();
});
