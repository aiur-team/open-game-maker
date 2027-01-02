import { QueryClient } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { testCategories, testControls } from '../../features/editor/shell/shell.testing';
import { editorApi, host, renderGame } from './GameScreen.preview.test.fixture';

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
  await waitFor(() => expect(view.container.querySelector('.ev')).toBeVisible());
  expect(view.container.querySelector('#edit-chat')).toHaveClass('library-composer');
  expect(view.container.querySelector('.game-frame')).not.toBeNull();
  expect(screen.queryByRole('navigation')).toBeNull();
  expect(screen.queryByRole('application')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Replay' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Scenes' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
  expect(screen.queryByRole('button', { name: 'Share this moment' })).toBeNull();
  expect(editorApi.getFallbackPalette).not.toHaveBeenCalled();
});
it('leaves the tools of a preview behind when one without them replaces it', async () => {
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
        editorCategories: testCategories,
        controls: testControls,
        palette: { categories: [], items: [] },
        tools: ['place'],
      },
    }),
  );
  expect(await screen.findByRole('navigation', { name: 'Categories' })).toBeVisible();
  expect(screen.getByRole('application')).toBeInTheDocument();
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

  await waitFor(() => expect(screen.queryByRole('application')).toBeNull());
  expect(screen.queryByRole('navigation')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Play' }));
  await waitFor(() => expect(host.controller.setMode).toHaveBeenLastCalledWith('play'));
  const menu = screen.getByRole('button', { name: 'Menu' });
  fireEvent.click(menu);
  fireEvent.click(menu);
  expect(host.controller.menuResume).toHaveBeenCalledOnce();
});
