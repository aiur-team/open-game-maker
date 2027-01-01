import { QueryClient } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { editorApi, host, renderGame } from './GameScreen.preview.test.fixture';
import '../../test/loaded-editor';

it('keeps an external preview and chat free of invented editing tools', async () => {
  editorApi.getDesignSnapshot.mockResolvedValue({
    rev: 0,
    buildId: editorApi.NO_BUILD_ID,
    doc: { schemaVersion: 1, globals: {}, entities: {} },
  });
  editorApi.getEditorPreviews.mockResolvedValue({
    previews: [
      { ticket: '12', branchId: 'main', buildId: 'preview-1', accessId: 'pv-1', createdAt: '2026-11-13T00:00:00Z' },
    ],
  });
  Object.assign(host.controller, { seekReplay: vi.fn() });
  const view = renderGame('/g/dusk-helm?mode=edit&scenes=fixture');
  await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
  act(() =>
    host.mountGameFrame.mock.calls.at(-1)?.[0]?.onState?.({
      bridgeState: 'ready',
      dropped: 0,
      manifest: {
        id: 'game',
        capabilities: ['external-game', 'no-snapshot'],
        palette: { categories: [], items: [] },
        tools: [],
        controls: [],
        gizmos: {},
        presentation: { minLogical: { w: 100, h: 100 } },
        dimension: '2d',
        view: 'main',
        saves: false,
      },
    }),
  );
  await screen.findByRole('button', { name: 'Chat' });
  expect(view.container.querySelector('.game-frame')).not.toBeNull();
  expect(screen.queryByLabelText('Game editor')).toBeNull();
  expect(screen.queryByLabelText('Library')).toBeNull();
  expect(screen.queryByLabelText('Editor canvas')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Replay' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Scenes' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
  expect(screen.queryByRole('button', { name: 'Share this moment' })).toBeNull();
  expect(editorApi.getFallbackPalette).not.toHaveBeenCalled();
});
it('keeps external preview input active after replacing a preview with an editor tool selected', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const firstPreview = {
    ticket: '12',
    branchId: 'main',
    buildId: 'preview-1',
    accessId: 'pv-1',
    createdAt: '2026-11-13T00:00:00Z',
  };
  editorApi.getDesignSnapshot.mockResolvedValue({
    rev: 0,
    buildId: editorApi.NO_BUILD_ID,
    doc: { schemaVersion: 1, globals: {}, entities: {} },
  });
  editorApi.getEditorPreviews.mockResolvedValue({ previews: [firstPreview] });
  renderGame('/g/game?mode=edit', client);
  await waitFor(() =>
    expect(host.mountGameFrame).toHaveBeenCalledWith(expect.objectContaining({ buildId: 'preview-1' })),
  );
  const manifest = {
    id: 'game',
    gizmos: {},
    presentation: { minLogical: { w: 100, h: 100 } },
    dimension: '2d',
    view: 'main',
    saves: false,
  };
  act(() =>
    host.mountGameFrame.mock.calls.at(-1)?.[0]?.onState?.({
      bridgeState: 'ready',
      dropped: 0,
      manifest: {
        ...manifest,
        capabilities: [],
        palette: {
          categories: [{ id: 'actors', label: 'Actors', kind: 'items' }],
          items: [{ prefab: 'skeleton', label: 'Skeleton', category: 'actors' }],
        },
        tools: ['place'],
      },
    }),
  );
  fireEvent.pointerDown(await screen.findByRole('button', { name: 'Skeleton' }), { pointerId: 1 });
  expect(screen.getByLabelText('Editor canvas')).toBeInTheDocument();
  expect(host.controller.setMode).toHaveBeenLastCalledWith('edit');

  act(() => {
    client.setQueryData(['editor-previews', 'game'], {
      previews: [{ ...firstPreview, buildId: 'preview-2', accessId: 'pv-2' }],
    });
  });
  await waitFor(() =>
    expect(host.mountGameFrame).toHaveBeenCalledWith(expect.objectContaining({ buildId: 'preview-2' })),
  );
  act(() =>
    host.mountGameFrame.mock.calls.at(-1)?.[0]?.onState?.({
      bridgeState: 'ready',
      dropped: 0,
      manifest: {
        ...manifest,
        capabilities: ['external-game', 'no-snapshot'],
        palette: { categories: [], items: [] },
        tools: [],
      },
    }),
  );

  expect(screen.queryByLabelText('Editor canvas')).toBeNull();
  expect(host.controller.setMode).toHaveBeenLastCalledWith('play');
  const menu = screen.getByRole('button', { name: 'Menu' });
  fireEvent.click(menu);
  fireEvent.click(menu);
  expect(host.controller.menuResume).toHaveBeenCalledOnce();
});
