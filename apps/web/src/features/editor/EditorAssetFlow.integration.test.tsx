import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate, useSearchParams } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

import type { GameManifest } from '@ogm/contracts/browser';

import { GameMenuProvider } from '../../app/GameMenu';
import { AllowlistScreen } from '../../routes/game/allowlist/AllowlistScreen';
import { EditorChrome } from './EditorChrome';
import type { EditorSessionState } from './session';

vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'creator' } } }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('adds a catalogue track and swaps it into the restored editor slot', async () => {
  const asset = (id: string, title: string) => ({
    id,
    title,
    kind: 'music',
    pack: { id: 'pack', title: 'Pack' },
    license: 'CC0-1.0',
    rights: { uses: ['in-game'], attribution: null },
    previews: { source: `/api/catalog/media/${id}` },
    usedIn: [],
  });
  const current = asset('current', 'Current');
  const added = asset('added', 'New track');
  const allowed = [current];
  const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/assets/allowlist')) {
      if (init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { ids: string[] };
        if (body.ids.includes(added.id)) allowed.push(added);
        return Response.json({ ok: true, sha: 'commit' });
      }
      return Response.json({ assets: allowed.map((entry) => ({ id: entry.id, asset: entry })) });
    }
    if (url.endsWith('/games/game')) return Response.json({ id: 'game', title: 'Sample' });
    if (url.endsWith('/editor/library')) return Response.json({});
    if (url === '/api/catalog/style-families') return Response.json([]);
    if (url === '/api/catalog/browser') {
      const body = JSON.parse(String(init?.body)) as { editorKind?: string };
      return Response.json({
        assets: body.editorKind === 'music' ? [added] : [],
        categories: [],
        trail: [],
        packs: {},
        nextCursor: null,
        editorFilterApplied: true,
      });
    }
    if (url.startsWith('/api/catalog/media/')) return new Response(new Uint8Array());
    return new Response(null, { status: 404 });
  });
  vi.stubGlobal('fetch', fetcher);
  // The picker UI stays real; only audio decoding is suspended in jsdom.
  vi.stubGlobal(
    'AudioContext',
    class {
      close() {
        return Promise.resolve();
      }
      decodeAudioData() {
        return new Promise(() => {});
      }
    },
  );
  const manifest = {
    palette: { categories: [], items: [] },
    tools: [],
    controls: [
      {
        id: 'scene.music',
        label: 'Music',
        scope: 'global',
        path: '/globals/scene.music',
        widget: { kind: 'asset', assetKind: 'music' },
        default: { id: current.id },
      },
      {
        id: 'scene.ambient',
        label: 'Ambient music',
        scope: 'global',
        path: '/globals/scene.ambient',
        widget: { kind: 'asset', assetKind: 'music' },
        default: { id: current.id },
      },
    ],
  } as unknown as GameManifest;
  const session = {
    doc: { schemaVersion: 1, globals: { 'scene.music': { id: current.id } }, entities: {} },
    selection: [],
    readOnly: false,
    saved: 'saved',
    tool: 'select',
    canUndo: false,
    canRedo: false,
  } as unknown as EditorSessionState;
  const onCommand = vi.fn();
  function EditorRoute() {
    const navigate = useNavigate();
    const [params, setParams] = useSearchParams();
    const controlId = params.get('assetPicker');
    return (
      <EditorChrome
        gameId="game"
        manifest={manifest}
        session={session}
        editorSearch={params.toString()}
        requestedAssetSlot={
          controlId ? { controlId, entityId: params.get('assetPickerTarget') ?? undefined } : undefined
        }
        onAssetSlotRestored={() => {
          const next = new URLSearchParams(params);
          next.delete('assetPicker');
          next.delete('assetPickerTarget');
          setParams(next, { replace: true });
        }}
        onCatalogueNavigate={(path) => navigate(path)}
        onCommand={onCommand}
        onTool={vi.fn()}
        onUndo={vi.fn()}
        onRedo={vi.fn()}
        onDelete={vi.fn()}
        onDuplicate={vi.fn()}
        onInstanceCount={vi.fn()}
      />
    );
  }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  render(
    <QueryClientProvider client={client}>
      <GameMenuProvider>
        <MemoryRouter initialEntries={['/g/game?mode=edit&v=branch']}>
          <Routes>
            <Route path="/g/:gameId" element={<EditorRoute />} />
            <Route path="/g/:gameId/assets" element={<AllowlistScreen />} />
          </Routes>
        </MemoryRouter>
      </GameMenuProvider>
    </QueryClientProvider>,
  );

  fireEvent.click(screen.getByRole('button', { name: 'Music' }));
  expect(await screen.findByRole('button', { name: 'Swap to Current' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Add from the catalogue' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Select New track' }));
  fireEvent.click(screen.getByRole('button', { name: 'Thumbs up on the selection' }));
  fireEvent.click(screen.getByRole('button', { name: 'Apply to the selection' }));
  await screen.findByRole('heading', { name: 'Music' });
  const preview = await screen.findByRole('button', { name: 'Play New track' });
  await waitFor(() => {
    const gets = fetcher.mock.calls.filter(([url, init]) => String(url).endsWith('/assets/allowlist') && !init?.method);
    expect(gets.length).toBeGreaterThanOrEqual(2);
  });
  preview.focus();
  fireEvent.click(preview);
  const swap = screen.getByRole('button', { name: 'Swap to New track' });
  const picker = screen.getByRole('group', { name: 'Music' });
  expect(picker).toHaveFocus();
  fireEvent.keyDown(picker, { key: 'Escape' });
  expect(swap).not.toBeInTheDocument();
  expect(onCommand).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: 'Music' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Play New track' }));
  fireEvent.click(screen.getByRole('button', { name: 'Ambient music' }));
  expect(screen.getByRole('button', { name: 'Swap to Current' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Play New track' })).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Music' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Play New track' }));
  fireEvent.click(screen.getByRole('button', { name: 'Swap to New track' }));
  expect(onCommand).toHaveBeenCalledWith({
    op: 'set',
    control: 'scene.music',
    targets: 'global',
    value: { id: added.id },
  });
});
