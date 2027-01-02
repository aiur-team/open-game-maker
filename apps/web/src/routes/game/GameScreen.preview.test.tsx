import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { composerControls } from '../../features/build-chat/composer.testing';
import { testCategories, testControls } from '../../features/editor/shell/shell.testing';
import { editorApi, host, branchList, preview, fallbackAdmission, renderGame } from './GameScreen.preview.test.fixture';
import { emptyScenery, placedPath, plantedScenery } from './scenery-arrival.fixture';

describe('GameScreen previews', () => {
  it('mounts drafts through authenticated frame assets', async () => {
    renderGame('/g/game?mode=edit');
    await waitFor(() =>
      expect(host.mountGameFrame).toHaveBeenCalledWith(expect.objectContaining({ authenticatedAssets: true })),
    );
  });
  it('advances from an approved concept to a populated scenery diorama', async () => {
    editorApi.getDesignSnapshot.mockResolvedValue({
      rev: 0,
      buildId: editorApi.NO_BUILD_ID,
      doc: { schemaVersion: 1, globals: {}, entities: {} },
    });
    editorApi.getEditorStage.mockResolvedValue({ stage: { kind: 'image', url: 'https://example.test/concept.webp' } });
    editorApi.getScenerySource.mockResolvedValue({
      scene: {
        version: 1,
        items: [
          {
            id: 'tree',
            assetId: 't3:fixture/tree',
            position: [0, 0, 0],
            rotation: [0, 0, 0],
            scale: [1, 1, 1],
            layer: 'mid',
          },
        ],
        terrain: [],
        lighting: 'warm-forest',
        camera: { position: [8, 8, 8], target: [0, 0, 0], zoom: 1 },
      },
      assets: [],
    });
    renderGame('/g/game?mode=edit');
    await waitFor(() => expect(preview.mountSceneryPreview).toHaveBeenCalled());
  });
  it('shows a newer replacement concept instead of an older diorama', async () => {
    editorApi.getDesignSnapshot.mockResolvedValue({
      rev: 0,
      buildId: editorApi.NO_BUILD_ID,
      doc: { schemaVersion: 1, globals: {}, entities: {} },
    });
    editorApi.getEditorStage.mockResolvedValue({
      stage: { kind: 'image', url: 'https://example.test/new.webp', at: '2026-11-13T12:00:00Z' },
    });
    editorApi.getScenerySource.mockResolvedValue({
      updatedAt: '2026-11-12T12:00:00Z',
      scene: {
        version: 1,
        items: [
          {
            id: 'tree',
            assetId: 't3:fixture/tree',
            position: [0, 0, 0],
            rotation: [0, 0, 0],
            scale: [1, 1, 1],
            layer: 'mid',
          },
        ],
        terrain: [],
        lighting: 'warm-forest',
        camera: { position: [8, 8, 8], target: [0, 0, 0], zoom: 1 },
      },
      assets: [],
    });
    const view = renderGame('/g/game?mode=edit');
    await waitFor(
      () => expect(view.container.querySelector('img[src="https://example.test/new.webp"]')).not.toBeNull(),
      { timeout: 8_000 },
    );
    expect(preview.mountSceneryPreview).not.toHaveBeenCalled();
  });
  it('refreshes the scenery when it arrives while the concept is already open', async () => {
    editorApi.getDesignSnapshot.mockResolvedValue({
      rev: 0,
      buildId: editorApi.NO_BUILD_ID,
      doc: { schemaVersion: 1, globals: {}, entities: {} },
    });
    editorApi.getEditorStage.mockResolvedValue({ stage: { kind: 'image', url: 'https://example.test/concept.webp' } });
    editorApi.getScenerySource.mockResolvedValueOnce(emptyScenery).mockResolvedValue(plantedScenery);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const view = renderGame('/g/game?mode=edit');
    await waitFor(
      () => expect(view.container.querySelector('img[src="https://example.test/concept.webp"]')).not.toBeNull(),
      { timeout: 8_000 },
    );
    expect(preview.mountSceneryPreview).not.toHaveBeenCalled();
    /* Scenery is polled twice a minute (#3002). */
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    await waitFor(() => expect(preview.mountSceneryPreview).toHaveBeenCalled(), { timeout: 8_000 });
    vi.useRealTimers();
  }, 15_000);
  it('uses an unmerged playable preview when no released build exists', async () => {
    editorApi.getDesignSnapshot.mockResolvedValue({
      rev: 0,
      buildId: editorApi.NO_BUILD_ID,
      doc: { schemaVersion: 1, globals: {}, entities: {} },
    });
    editorApi.getEditorPreviews.mockResolvedValue({
      previews: [
        {
          ticket: '12',
          branchId: 'main',
          buildId: 'preview-11111111-1111-1111-1111-111111111111',
          accessId: 'pv-1',
          createdAt: '2026-11-13T00:00:00Z',
        },
      ],
    });
    renderGame('/g/game?mode=edit');
    await waitFor(() =>
      expect(host.mountGameFrame).toHaveBeenCalledWith(
        expect.objectContaining({
          buildId: 'preview-11111111-1111-1111-1111-111111111111',
          preview: true,
          previewTicket: '12',
          authenticatedAssets: true,
        }),
      ),
    );
    expect(editorApi.getPreviewDesign).toHaveBeenCalledWith(
      'game',
      '12',
      'preview-11111111-1111-1111-1111-111111111111',
    );
    expect(screen.getByRole('progressbar', { name: 'Loading' })).toBeInTheDocument();
    expect(preview.mountSceneryPreview).not.toHaveBeenCalled();
    act(() =>
      host.mountGameFrame.mock.calls.at(-1)?.[0]?.onState?.({
        bridgeState: 'ready',
        dropped: 0,
        manifest: {
          id: 'game',
          capabilities: [],
          editorCategories: testCategories.map((category) => ({ ...category, screenshot: 'art/tile.png' })),
          controls: testControls,
          palette: { categories: [], items: [] },
          tools: ['place'],
          gizmos: {},
          presentation: { minLogical: { w: 100, h: 100 } },
          dimension: '2d',
          view: 'main',
          saves: false,
        },
      }),
    );
    const tile = await screen.findByRole('button', { name: 'Sound' });
    expect(tile.querySelector('img')).toHaveAttribute(
      'src',
      '/api/v1/artifacts/media/p/game/12/preview-11111111-1111-1111-1111-111111111111/art/tile.png',
    );
  });
  it('does not show a preview belonging to a different branch', async () => {
    editorApi.getDesignSnapshot.mockResolvedValue({
      rev: 0,
      buildId: editorApi.NO_BUILD_ID,
      doc: { schemaVersion: 1, globals: {}, entities: {} },
    });
    editorApi.getEditorPreviews.mockResolvedValue({
      previews: [
        {
          ticket: '12',
          branchId: 'other',
          buildId: 'preview-11111111-1111-1111-1111-111111111111',
          accessId: 'pv-1',
          createdAt: '2026-11-13T00:00:00Z',
        },
      ],
    });
    editorApi.getEditorStage.mockResolvedValue({ stage: { kind: 'image', url: 'https://example.test/concept.webp' } });
    const view = renderGame('/g/game?mode=edit');
    await waitFor(() =>
      expect(view.container.querySelector('img[src="https://example.test/concept.webp"]')).not.toBeNull(),
    );
    expect(host.mountGameFrame).not.toHaveBeenCalled();
    expect(editorApi.getPreviewDesign).not.toHaveBeenCalled();
  });
  it('edits a side-branch preview locally without admitting a job or saving a transaction', async () => {
    branchList.value = [{ id: 'b_side', name: 'side' }];
    editorApi.getDesignSnapshot.mockResolvedValue({
      rev: 0,
      buildId: editorApi.NO_BUILD_ID,
      doc: { schemaVersion: 1, globals: {}, entities: {} },
    });
    editorApi.getEditorPreviews.mockResolvedValue({
      previews: [
        {
          ticket: '12',
          branchId: 'b_side',
          buildId: 'preview-11111111-1111-1111-1111-111111111111',
          accessId: 'pv-1',
          createdAt: '2026-11-13T00:00:00Z',
        },
      ],
    });
    renderGame('/g/game?v=b_side&mode=edit');
    await waitFor(() =>
      expect(host.mountGameFrame).toHaveBeenCalledWith(
        expect.objectContaining({ buildId: 'preview-11111111-1111-1111-1111-111111111111' }),
      ),
    );
    act(() =>
      host.mountGameFrame.mock.calls.at(-1)?.[0]?.onState?.({
        bridgeState: 'ready',
        dropped: 0,
        manifest: {
          id: 'game',
          capabilities: [],
          editorCategories: testCategories,
          controls: testControls,
          palette: { categories: [], items: [] },
          tools: ['place'],
          gizmos: {},
          presentation: { minLogical: { w: 100, h: 100 } },
          dimension: '2d',
          view: 'main',
          saves: false,
        },
      }),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Settings' }));
    fireEvent.change(screen.getByRole('slider', { name: 'Enemy speed' }), { target: { value: '7' } });
    await waitFor(() =>
      expect(host.controller.applyDesign.mock.calls.flatMap(([, , patches]) => patches)).toContainEqual(
        expect.objectContaining({ path: ['globals', 'enemy.speed'], value: 7 }),
      ),
    );
    expect(editorApi.postTransaction).not.toHaveBeenCalled();
    expect(fallbackAdmission.admitJob).not.toHaveBeenCalled();
  });
  it('requests branch-scoped scenery for an unbuilt side branch', async () => {
    branchList.value = [
      { id: 'b_main', name: 'main' },
      { id: 'b_side', name: 'side' },
    ];
    editorApi.getDesignSnapshot.mockResolvedValue({
      rev: 0,
      buildId: editorApi.NO_BUILD_ID,
      doc: { schemaVersion: 1, globals: {}, entities: {} },
    });
    editorApi.getEditorStage.mockResolvedValue({ stage: { kind: 'image', url: 'https://example.test/concept.webp' } });
    const view = renderGame('/g/game?v=b_side&mode=edit');
    await waitFor(() =>
      expect(view.container.querySelector('img[src="https://example.test/concept.webp"]')).not.toBeNull(),
    );
    await waitFor(() => expect(editorApi.getScenerySource).toHaveBeenCalledWith('game', 'b_side'));
    expect(preview.mountSceneryPreview).not.toHaveBeenCalled();
  });
  /* The scene file is the game's picture before it has a build. */
  it('asks for no scene file of a game with a build', async () => {
    renderGame('/g/game?mode=edit');
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalledOnce());
    act(() =>
      host.mountGameFrame.mock.calls.at(-1)?.[0]?.onState?.({
        bridgeState: 'ready',
        dropped: 0,
        manifest: {
          capabilities: ['scenery'],
          palette: { categories: [], items: [] },
          tools: [],
          gizmos: {},
          presentation: { minLogical: { w: 640, h: 360 } },
          dimension: '3d',
          view: 'fixed',
        },
      }),
    );
    await waitFor(() => expect(document.querySelector('.ev')).toBeVisible());
    expect(editorApi.getScenerySource).not.toHaveBeenCalled();
    expect(editorApi.getFallbackPalette).not.toHaveBeenCalled();
    expect(host.mountGameFrame).toHaveBeenCalledOnce();
  });
  it('opens no-build scenery without saving a design transaction', async () => {
    editorApi.getDesignSnapshot.mockResolvedValue({
      rev: 0,
      buildId: editorApi.NO_BUILD_ID,
      doc: { schemaVersion: 1, globals: {}, entities: {} },
    });
    editorApi.getScenerySource.mockResolvedValue({
      scene: {
        version: 1,
        items: [],
        terrain: placedPath,
        lighting: 'warm-forest',
        camera: { position: [8, 8, 8], target: [0, 0, 0], zoom: 1 },
      },
      assets: [],
    });
    renderGame('/g/game?mode=edit');
    await waitFor(() => expect(preview.mountSceneryPreview).toHaveBeenCalled());
    await act(async () => {});
    expect(editorApi.acquireLease).not.toHaveBeenCalled();
    expect(editorApi.postTransaction).not.toHaveBeenCalled();
    expect(host.mountGameFrame).not.toHaveBeenCalled();
  });

  it('opens the settings pages when playing a new empty game', async () => {
    editorApi.getDesignSnapshot.mockResolvedValue({
      rev: 0,
      buildId: editorApi.NO_BUILD_ID,
      doc: { schemaVersion: 1, globals: {}, entities: {} },
    });
    editorApi.getScenerySource.mockResolvedValue({
      scene: {
        version: 1,
        items: [],
        terrain: placedPath,
        lighting: 'warm-forest',
        camera: { position: [8, 8, 8], target: [0, 0, 0], zoom: 1 },
      },
      assets: [],
    });
    renderGame('/g/game?mode=edit');
    await waitFor(() => expect(preview.mountSceneryPreview).toHaveBeenCalled());
    act(() =>
      preview.mountSceneryPreview.mock.calls.at(-1)?.[3]({
        bridgeState: 'ready',
        dropped: 0,
        manifest: {
          capabilities: ['scenery'],
          palette: { categories: [], items: [] },
          tools: [],
          gizmos: {},
          inputs: { actions: [] },
          presentation: { minLogical: { w: 100, h: 100 } },
          dimension: '3d',
          view: 'fixed',
        },
      }),
    );
    for (let press = 0; press < 2; press++) fireEvent.click(await screen.findByRole('button', { name: /^Play$/ }));
    fireEvent.click(screen.getByRole('button', { name: /^Menu$/ }));
    const pause = await screen.findByRole('dialog', { name: 'Paused' });
    fireEvent.click(within(pause).getByRole('button', { name: 'More' }));
    expect(await screen.findByRole('button', { name: 'Accessibility' })).toBeVisible();
  });

  it('shows the picture of a game without a build, and sends nothing when it is tapped', async () => {
    editorApi.getDesignSnapshot.mockResolvedValue({
      rev: 0,
      buildId: editorApi.NO_BUILD_ID,
      doc: { schemaVersion: 1, globals: {}, entities: {} },
    });
    editorApi.getScenerySource.mockResolvedValue({
      scene: {
        version: 1,
        items: [],
        terrain: placedPath,
        lighting: 'warm-forest',
        camera: { position: [8, 8, 8], target: [0, 0, 0], zoom: 1 },
      },
      assets: [],
    });
    renderGame('/g/game?mode=edit');
    await waitFor(() => expect(preview.mountSceneryPreview).toHaveBeenCalled());
    act(() =>
      preview.mountSceneryPreview.mock.calls.at(-1)?.[3]({
        bridgeState: 'ready',
        dropped: 0,
        manifest: {
          capabilities: ['scenery'],
          palette: {
            categories: [{ id: 'trees', label: 'Trees', kind: 'items' }],
            items: [{ prefab: 'scenery:t3:fixture/tree', label: 'Tree', category: 'trees' }],
          },
          tools: ['place'],
          gizmos: {},
          presentation: { minLogical: { w: 100, h: 100 } },
          dimension: '3d',
          view: 'fixed',
        },
      }),
    );
    const chat = document.getElementById('edit-chat')!;
    await waitFor(() => expect(composerControls(chat).input).toBeEnabled());
    expect(chat).toHaveClass('library-composer');
    expect(screen.queryByRole('application')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Tree' })).toBeNull();
    const picture = document.querySelector('.game-frame')!;
    const middle = { bubbles: true, pointerId: 1, clientX: 50, clientY: 50 };
    fireEvent.pointerDown(picture, middle);
    fireEvent.pointerUp(picture, middle);
    fireEvent.click(picture, middle);
    await act(async () => {});
    expect(fallbackAdmission.admitJob).not.toHaveBeenCalled();
    expect(editorApi.postTransaction).not.toHaveBeenCalled();
    fireEvent.change(composerControls(chat).input, { target: { value: 'Plant more trees' } });
    expect(composerControls(chat).input).toHaveValue('Plant more trees');
  });

  it('says why the chat is off on a version without a build', async () => {
    branchList.value = [{ id: 'b_side', name: 'side' }];
    editorApi.getDesignSnapshot.mockResolvedValue({
      rev: 0,
      buildId: editorApi.NO_BUILD_ID,
      doc: { schemaVersion: 1, globals: {}, entities: {} },
    });
    const lighting = {
      version: 1,
      items: [],
      terrain: placedPath,
      lighting: 'warm-forest',
      camera: { position: [8, 8, 8], target: [0, 0, 0], zoom: 1 },
    };
    editorApi.getScenerySource.mockResolvedValue({ scene: lighting, assets: [] });
    const { container } = renderGame('/g/game?v=b_side&mode=edit');
    await waitFor(() => expect(preview.mountSceneryPreview).toHaveBeenCalled());
    act(() =>
      preview.mountSceneryPreview.mock.calls.at(-1)?.[3]({
        bridgeState: 'ready',
        dropped: 0,
        manifest: {
          capabilities: ['scenery'],
          palette: { categories: [{ id: 'light', label: 'Light', kind: 'panel' }], items: [] },
          tools: ['place'],
          gizmos: {},
          presentation: { minLogical: { w: 100, h: 100 } },
          dimension: '3d',
          view: 'fixed',
        },
      }),
    );
    const reason = 'Agent edits are only available on the main version.';
    const hint = await screen.findByText(reason);
    expect(hint).toBeVisible();
    expect(hint.closest('.game-stage')).not.toBeNull();
    const bar = container.querySelector('#edit-chat aiur-composer');
    expect(bar).toHaveAttribute('placeholder', reason);
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    const ask = await screen.findByRole('button', { name: 'Ask for a change' });
    expect(ask).toBeDisabled();
    expect(ask).toHaveAccessibleDescription(reason);
    expect(fallbackAdmission.admitJob).not.toHaveBeenCalled();
    expect(editorApi.postTransaction).not.toHaveBeenCalled();
  });

  it('does not open a transaction stream for a no-build scene', async () => {
    editorApi.getDesignSnapshot.mockResolvedValue({
      rev: 0,
      buildId: editorApi.NO_BUILD_ID,
      doc: { schemaVersion: 1, globals: {}, entities: {} },
    });
    editorApi.getScenerySource.mockResolvedValue({
      scene: {
        version: 1,
        items: [],
        terrain: placedPath,
        lighting: 'warm-forest',
        camera: { position: [8, 8, 8], target: [0, 0, 0], zoom: 1 },
      },
      assets: [],
    });
    renderGame('/g/game?mode=edit');
    await waitFor(() => expect(preview.mountSceneryPreview).toHaveBeenCalled());
    await waitFor(() => expect(host.controller.applyDesign).toHaveBeenCalled());
    expect(editorApi.openTransactionStream).not.toHaveBeenCalled();
  });

  it('keeps the game menu available while editing scenery', async () => {
    editorApi.getDesignSnapshot.mockResolvedValue({
      rev: 0,
      buildId: editorApi.NO_BUILD_ID,
      doc: { schemaVersion: 1, globals: {}, entities: {} },
    });
    editorApi.getScenerySource.mockResolvedValue({
      scene: {
        version: 1,
        items: [],
        terrain: placedPath,
        lighting: 'warm-forest',
        camera: { position: [8, 8, 8], target: [0, 0, 0], zoom: 1 },
      },
      assets: [],
    });
    renderGame('/g/game?mode=edit');
    await waitFor(() => expect(preview.mountSceneryPreview).toHaveBeenCalled());
    act(() =>
      preview.mountSceneryPreview.mock.calls.at(-1)?.[3]({
        bridgeState: 'ready',
        dropped: 0,
        manifest: {
          capabilities: ['scenery'],
          palette: { categories: [], items: [] },
          tools: [],
          gizmos: {},
          presentation: { minLogical: { w: 640, h: 360 } },
          dimension: '3d',
          view: 'fixed',
        },
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    await waitFor(() =>
      expect(within(screen.getByRole('group', { name: 'Menu' })).getByRole('button', { name: 'Games' })).toBeVisible(),
    );
  });
});
