import type { EditorLibrary } from '@ogm/contracts/browser';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GameMenuProvider, useGameMenu } from '../../app/GameMenu';
import { notifyState } from '../../lib/notify/slice';

type MockFrameState = {
  bridgeState: 'connecting' | 'ready' | 'error';
  dropped: number;
  manifest?: unknown;
  error?: string;
  errorCode?: string;
  load?: { phase: 'boot' | 'ready' | 'stream'; loaded: number; total: number; done: boolean };
};

type MockMountOptions = {
  onSaveWrite?(payload: { saveSchemaVersion: number; data: unknown }): void;
  onState?(state: MockFrameState): void;
  onLoadDone?(measurement: { ms: number; fetchedBytes: number; cachedBytes: number }): void;
  onLoadStalled?(measurement: { ms: number; fetchedBytes: number; cachedBytes: number }): void;
};

const editorApi = vi.hoisted(() => ({
  NO_BUILD_ID: 'build_00000000000000000000000000',
  acquireLease: vi.fn(),
  getDesignSnapshot: vi.fn(),
  getGame: vi.fn(),
  getFallbackPalette: vi.fn(),
  getEditorPreviews: vi.fn(),
  getEditorStage: vi.fn(),
  getPreviewDesign: vi.fn(),
  getScenerySource: vi.fn(),
  getOptionalPublished: vi.fn(),
  getOptionalReapply: vi.fn(),
  getOptionalSaves: vi.fn(),
  getSave: vi.fn(),
  heartbeatLease: vi.fn(),
  listJobs: vi.fn(),
  openTransactionStream: vi.fn(),
  postTransaction: vi.fn(),
  postAnalyticsEvent: vi.fn(),
  putSave: vi.fn(),
  releaseLease: vi.fn(),
  requestDraftGrant: vi.fn(),
  submitReapply: vi.fn(),
}));

const host = vi.hoisted(() => {
  const controller = {
    applyDesign: vi.fn(),
    camera: vi.fn(),
    dispose: vi.fn(),
    onEvent: vi.fn(() => vi.fn()),
    onPicked: vi.fn(() => vi.fn()),
    onSaveLoadError: vi.fn(() => vi.fn()),
    onSaveWrite: vi.fn((callback: (save: unknown) => void) => {
      void callback;
      return vi.fn();
    }),
    onScreen: vi.fn(() => vi.fn()),
    pick: vi.fn(),
    menuResume: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
    select: vi.fn(),
    sendRoomMessage: vi.fn(),
    setMode: vi.fn(),
    setSettings: vi.fn(),
    validatePlacement: vi.fn().mockResolvedValue({ ok: true }),
    state: vi.fn(() => ({ bridgeState: 'connecting' as const, dropped: 0 })),
  };
  return {
    controller,
    mountGameFrame: vi.fn((options?: MockMountOptions) => {
      void options;
      return controller;
    }),
  };
});

vi.mock('../../features/editor/api', () => editorApi);
vi.mock('../../lib/api/capability', () => ({
  useCreatorCapability: () => true,
  useCapability: () => ({ data: { requireGameGrants: false } }),
}));
/* Previews are edited by the game maker who owns the game. */
vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'owner' } } }) }));
vi.mock('../admin/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../admin/api')>()),
  useAdminMe: () => ({ data: { user: { id: 'owner' }, capability: 'creator', platformRole: 'none' } }),
}));
const branchList = vi.hoisted(() => ({ value: undefined as Array<{ id: string; name: string }> | undefined }));
vi.mock('../games/useBranches', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../games/useBranches')>()),
  useBranches: () => ({ data: branchList.value }),
}));
vi.mock('../../features/editor/frame', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../features/editor/frame')>()),
  ...host,
}));
const preview = vi.hoisted(() => ({ mountSceneryPreview: vi.fn() }));
vi.mock('../../features/editor/scenery-preview', () => preview);
const fallbackAdmission = vi.hoisted(() => ({ admitJob: vi.fn() }));
vi.mock('../../features/scope-chat/admit', () => fallbackAdmission);

import { useDock } from '../../features/build-chat/dock';
import { GameScreen } from './GameScreen';

function GameMenuProbe() {
  const { controls, open, setOpen } = useGameMenu();
  return (
    <aside data-testid="game-menu-probe">
      <button type="button" aria-label="Menu" onClick={() => setOpen(!open)} />
      {open && controls ? (
        <div role="group" aria-label="Menu">
          {controls.actions.map((action) => (
            <button
              key={action.id}
              type="button"
              aria-label={action.label}
              disabled={action.disabled}
              onClick={() => {
                if (action.checked === undefined) setOpen(false);
                action.onSelect();
              }}
            />
          ))}
          {controls.extras}
        </div>
      ) : null}
    </aside>
  );
}

function renderGame(entry = '/g/game', client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <GameMenuProvider>
          <GameMenuProbe />
          <Routes>
            <Route path="/g/:gameId" element={<GameScreen />} />
            <Route path="/all" element={<h1>Games destination</h1>} />
          </Routes>
        </GameMenuProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  branchList.value = undefined;
  preview.mountSceneryPreview.mockReturnValue(host.controller);
  useDock.getState().reset();
  editorApi.getGame.mockResolvedValue({ id: 'game', title: 'Goblin Cellar', canEdit: true, ownerId: 'owner' });
  editorApi.requestDraftGrant.mockResolvedValue({ grant: 'test-grant' });
  editorApi.getFallbackPalette.mockResolvedValue({ mode: 'request', palette: { categories: [], items: [] } });
  editorApi.getEditorPreviews.mockResolvedValue({ previews: [] });
  editorApi.getEditorStage.mockResolvedValue({ stage: null });
  editorApi.getScenerySource.mockRejectedValue(new Error('unavailable'));
  editorApi.getPreviewDesign.mockResolvedValue({ rev: 0, doc: { schemaVersion: 1, globals: {}, entities: {} } });
  fallbackAdmission.admitJob.mockResolvedValue({ kind: 'accepted', jobId: 'job' });
  editorApi.getOptionalPublished.mockResolvedValue({ available: false });
  editorApi.listJobs.mockResolvedValue({ jobs: [] });
  editorApi.getDesignSnapshot.mockResolvedValue({
    rev: 4,
    buildId: 'build',
    doc: { schemaVersion: 1, globals: {}, entities: {} },
  });
  editorApi.acquireLease.mockResolvedValue({
    ok: true,
    lease: { token: 3, expiresAt: '2026-11-02T03:00:00.000Z' },
  });
  editorApi.heartbeatLease.mockResolvedValue({
    ok: true,
    lease: { token: 3, expiresAt: '2026-11-02T03:01:00.000Z' },
  });
  editorApi.releaseLease.mockResolvedValue({
    ok: true,
    lease: { token: 3, expiresAt: '2026-11-02T03:01:00.000Z' },
  });
  editorApi.postTransaction.mockResolvedValue({ ok: true, rev: 5 });
  editorApi.postAnalyticsEvent.mockResolvedValue({ accepted: 1, rejected: [] });
  editorApi.openTransactionStream.mockReturnValue({
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    close: vi.fn(),
  });
  host.controller.state.mockReturnValue({ bridgeState: 'connecting', dropped: 0 });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  delete window.__ogmHost;
  Reflect.deleteProperty(host.controller, 'seekReplay');
});

describe('GameScreen previews', () => {
  it('obtains an owner grant before mounting a draft', async () => {
    renderGame('/g/game?mode=edit');
    await waitFor(() => expect(editorApi.requestDraftGrant).toHaveBeenCalledWith('game', 'build'));
    await waitFor(() =>
      expect(host.mountGameFrame).toHaveBeenCalledWith(expect.objectContaining({ draftGrant: 'test-grant' })),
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
    const scene = {
      version: 1,
      items: [],
      terrain: [],
      lighting: 'warm-forest',
      camera: { position: [8, 8, 8], target: [0, 0, 0], zoom: 1 },
    };
    editorApi.getScenerySource.mockResolvedValueOnce({ scene, assets: [] }).mockResolvedValue({
      scene: {
        ...scene,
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
      },
      assets: [],
    });
    const view = renderGame('/g/game?mode=edit');
    await waitFor(
      () => expect(view.container.querySelector('img[src="https://example.test/concept.webp"]')).not.toBeNull(),
      { timeout: 8_000 },
    );
    await waitFor(() => expect(preview.mountSceneryPreview).toHaveBeenCalled(), { timeout: 8_000 });
  }, 15_000);
  it('shows the interim limit and reset when a scope placement is refused', async () => {
    fallbackAdmission.admitJob.mockResolvedValueOnce({
      kind: 'refused',
      error: 'energy_limit_reached',
      reason: 'weekly_user',
      window: 'week',
      resetsAt: '2026-11-30T08:00:00.000Z',
      offers: ['ask_admin'],
    });
    editorApi.getDesignSnapshot.mockResolvedValue({
      rev: 0,
      buildId: editorApi.NO_BUILD_ID,
      doc: { schemaVersion: 1, globals: {}, entities: {} },
    });
    editorApi.getEditorStage.mockResolvedValue({ stage: { kind: 'image', url: 'https://example.test/concept.webp' } });
    editorApi.getFallbackPalette.mockResolvedValue({
      mode: 'request',
      palette: {
        categories: [{ id: 'scenery', label: 'Scenery', kind: 'items' }],
        items: [{ prefab: 'scope:0', label: 'Forest trees', category: 'scenery' }],
      },
    });
    const view = renderGame('/g/game?mode=edit');
    await waitFor(() =>
      expect(view.container.querySelector('img[src="https://example.test/concept.webp"]')).not.toBeNull(),
    );
    const image = view.container.querySelector('img[src="https://example.test/concept.webp"]')!;
    Object.defineProperties(image, { naturalWidth: { value: 100 }, naturalHeight: { value: 100 } });
    vi.spyOn(image, 'getBoundingClientRect').mockReturnValue({ width: 100, height: 100 } as DOMRect);
    fireEvent.load(image);
    await waitFor(() => expect(editorApi.getFallbackPalette).toHaveBeenCalled());
    fireEvent.pointerDown(await screen.findByRole('button', { name: 'Forest trees' }, { timeout: 5_000 }), {
      pointerId: 1,
    });
    const canvas = await screen.findByLabelText('Editor canvas');
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 100, height: 100 } as DOMRect);
    fireEvent.pointerDown(canvas, { clientX: 25, clientY: 50, pointerId: 2 });
    fireEvent.pointerUp(canvas, { clientX: 25, clientY: 50, pointerId: 2 });
    await waitFor(() => expect(fallbackAdmission.admitJob).toHaveBeenCalledOnce());
    await waitFor(() =>
      expect(
        notifyState().toasts.some(({ text }) =>
          /The interim weekly job limit is exhausted\. The limit resets/.test(text),
        ),
      ).toBe(true),
    );
    expect(editorApi.postTransaction).not.toHaveBeenCalled();
  });
  it('uses an unmerged playable preview when no released build exists', async () => {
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
    renderGame('/g/game?mode=edit');
    await waitFor(() =>
      expect(host.mountGameFrame).toHaveBeenCalledWith(expect.objectContaining({ buildId: 'pv-1', preview: true })),
    );
    expect(editorApi.getPreviewDesign).toHaveBeenCalledWith('game', '12', 'preview-1');
    expect(screen.getByRole('progressbar', { name: 'Loading' })).toBeInTheDocument();
    expect(preview.mountSceneryPreview).not.toHaveBeenCalled();
    act(() =>
      host.mountGameFrame.mock.calls.at(-1)?.[0]?.onState?.({
        bridgeState: 'ready',
        dropped: 0,
        manifest: {
          id: 'game',
          capabilities: [],
          palette: {
            categories: [{ id: 'actors', label: 'Actors', kind: 'items' }],
            items: [
              {
                prefab: 'skeleton',
                label: 'Skeleton',
                category: 'actors',
                thumbnail: 'art/skeleton.png',
                assetId: 'asset',
              },
            ],
          },
          tools: ['place'],
          gizmos: {},
          presentation: { minLogical: { w: 100, h: 100 } },
          dimension: '2d',
          view: 'main',
          saves: false,
        },
      }),
    );
    await waitFor(() => expect(editorApi.getScenerySource).toHaveBeenCalledWith('game', 'main', 'preview-1'));
    const item = await screen.findByRole('button', { name: 'Skeleton' });
    expect(item.querySelector('img')).toHaveAttribute('src', 'http://127.0.0.1:10000/p/game/pv-1/art/skeleton.png');
    fireEvent.pointerDown(item, { pointerId: 1 });
    const canvas = screen.getByLabelText('Editor canvas');
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 100, height: 100 } as DOMRect);
    fireEvent.pointerDown(canvas, { clientX: 25, clientY: 50, pointerId: 2 });
    fireEvent.pointerUp(canvas, { clientX: 25, clientY: 50, pointerId: 2 });
    await waitFor(() => expect(fallbackAdmission.admitJob).toHaveBeenCalledOnce());
    expect(editorApi.postTransaction).not.toHaveBeenCalled();
  });
  it('does not show a preview belonging to a different branch', async () => {
    editorApi.getDesignSnapshot.mockResolvedValue({
      rev: 0,
      buildId: editorApi.NO_BUILD_ID,
      doc: { schemaVersion: 1, globals: {}, entities: {} },
    });
    editorApi.getEditorPreviews.mockResolvedValue({
      previews: [
        { ticket: '12', branchId: 'other', buildId: 'preview-1', accessId: 'pv-1', createdAt: '2026-11-13T00:00:00Z' },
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
        { ticket: '12', branchId: 'b_side', buildId: 'preview-1', accessId: 'pv-1', createdAt: '2026-11-13T00:00:00Z' },
      ],
    });
    renderGame('/g/game?v=b_side&mode=edit');
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalledWith(expect.objectContaining({ buildId: 'pv-1' })));
    act(() =>
      host.mountGameFrame.mock.calls.at(-1)?.[0]?.onState?.({
        bridgeState: 'ready',
        dropped: 0,
        manifest: {
          id: 'game',
          capabilities: [],
          palette: {
            categories: [{ id: 'actors', label: 'Actors', kind: 'items' }],
            items: [{ prefab: 'skeleton', label: 'Skeleton', category: 'actors' }],
          },
          tools: ['place'],
          gizmos: {},
          presentation: { minLogical: { w: 100, h: 100 } },
          dimension: '2d',
          view: 'main',
          saves: false,
        },
      }),
    );
    fireEvent.pointerDown(await screen.findByRole('button', { name: 'Skeleton' }), { pointerId: 1 });
    const canvas = screen.getByLabelText('Editor canvas');
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 100, height: 100 } as DOMRect);
    fireEvent.pointerDown(canvas, { pointerId: 2, clientX: 25, clientY: 50 });
    await waitFor(() => expect(host.controller.validatePlacement).toHaveBeenCalled());
    fireEvent.pointerUp(canvas, { pointerId: 2, clientX: 25, clientY: 50 });
    await waitFor(() =>
      expect(host.controller.applyDesign).toHaveBeenCalledWith(
        expect.any(Number),
        expect.objectContaining({ entities: expect.objectContaining({}) }),
        expect.arrayContaining([expect.objectContaining({ path: expect.arrayContaining(['entities']) })]),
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
  it('offers the starter brushes when the game and fallback have no items', async () => {
    renderGame('/g/game?mode=edit');
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
    act(() =>
      host.mountGameFrame.mock.calls.at(-1)?.[0]?.onState?.({
        bridgeState: 'ready',
        dropped: 0,
        manifest: {
          id: 'game',
          capabilities: ['scenery'],
          palette: { categories: [{ id: 'light', label: 'Light', kind: 'panel' }], items: [] },
          tools: [],
          gizmos: {},
          presentation: { minLogical: { w: 100, h: 100 } },
          dimension: '2d',
          view: 'main',
          saves: false,
        },
      }),
    );
    fireEvent.click(await screen.findByLabelText('Game editor'));
    const grass = await screen.findByRole('button', { name: 'Grass' });
    expect(screen.getByRole('button', { name: 'Light' })).toBeVisible();
    fireEvent.pointerDown(grass, { pointerId: 1 });
    await waitFor(() => expect(host.controller.setMode).toHaveBeenLastCalledWith('edit'));
    const canvas = await screen.findByLabelText('Editor canvas');
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 100, height: 100 } as DOMRect);
    fireEvent.pointerDown(canvas, { clientX: 25, clientY: 50, pointerId: 2 });
    fireEvent.pointerUp(canvas, { clientX: 25, clientY: 50, pointerId: 2 });
    await waitFor(() => expect(fallbackAdmission.admitJob).toHaveBeenCalledOnce());
    expect(fallbackAdmission.admitJob.mock.calls[0]?.[0].plan.summary).toContain('scenery-band:grass');
    fireEvent.pointerDown(grass, { pointerId: 3 });
    expect(host.controller.setMode).toHaveBeenLastCalledWith('edit');
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    await waitFor(() => expect(host.controller.setMode).toHaveBeenLastCalledWith('play'));
    expect(screen.queryByLabelText('Editor canvas')).toBeNull();
  });
  it('shows the editor rail, chat, scenes and library without manifest editor declarations', async () => {
    editorApi.getFallbackPalette.mockResolvedValue({
      mode: 'request',
      palette: {
        categories: [{ id: 'scenery', label: 'Scenery', kind: 'items' }],
        items: [{ prefab: 'tree', label: 'Tree', category: 'scenery' }],
      },
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData<EditorLibrary>(['editor', 'library', 'game'], {
      groups: [{ id: 'nature', label: 'Nature' }],
      packs: [{ id: 'test-pack', label: 'Test pack' }],
      items: [{ id: 'test-tree', label: 'Tree', group: 'nature', tag: 'Tree', pack: 'test-pack' }],
    });
    renderGame('/g/game?mode=edit', client);
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
    act(() =>
      host.mountGameFrame.mock.calls.at(-1)?.[0]?.onState?.({
        bridgeState: 'ready',
        dropped: 0,
        manifest: {
          id: 'game',
          capabilities: [],
          palette: { categories: [], items: [] },
          tools: [],
          gizmos: {},
          presentation: { minLogical: { w: 100, h: 100 } },
          dimension: '2d',
          view: 'main',
          saves: false,
          scenarios: ['cellar-entry'],
        },
      }),
    );
    fireEvent.click(await screen.findByLabelText('Game editor'));
    expect(await screen.findByRole('button', { name: 'Tree' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Chat' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Scenes' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Library' })).toBeVisible();
  });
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
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalledWith(expect.objectContaining({ buildId: 'pv-1' })));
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
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalledWith(expect.objectContaining({ buildId: 'pv-2' })));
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
  it('loads matching scenery thumbnail sources without restarting a running build', async () => {
    let finish!: (value: unknown) => void;
    editorApi.getScenerySource.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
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
    await waitFor(() => expect(editorApi.getScenerySource).toHaveBeenCalledOnce());
    await act(async () =>
      finish({
        scene: {
          version: 1,
          items: [],
          terrain: [],
          lighting: 'warm-forest',
          camera: { position: [8, 8, 8], target: [0, 0, 0], zoom: 1 },
        },
        assets: [],
      }),
    );
    expect(host.mountGameFrame).toHaveBeenCalledOnce();
  });
  it('loads locked palette assets for a game without scenery capability', async () => {
    renderGame('/g/game?mode=edit');
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalledOnce());
    act(() =>
      host.mountGameFrame.mock.calls.at(-1)?.[0]?.onState?.({
        bridgeState: 'ready',
        dropped: 0,
        manifest: {
          capabilities: [],
          palette: {
            categories: [{ id: 'monsters', label: 'Monsters', kind: 'items' }],
            items: [{ prefab: 'goblin1', label: 'Goblin', category: 'monsters', assetId: 'orc', assetSha: 'hash' }],
          },
          tools: [],
          gizmos: {},
          presentation: { minLogical: { w: 640, h: 360 } },
          dimension: '3d',
          view: 'fixed',
        },
      }),
    );
    await waitFor(() => expect(editorApi.getScenerySource).toHaveBeenCalledWith('game', 'main', 'build'));
    expect(host.mountGameFrame).toHaveBeenCalledOnce();
  });
  it('pins a native scenery palette to the running build', async () => {
    renderGame('/g/game?mode=edit');
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalledOnce());
    act(() =>
      host.mountGameFrame.mock.calls.at(-1)?.[0]?.onState?.({
        bridgeState: 'ready',
        dropped: 0,
        manifest: {
          capabilities: ['scenery'],
          palette: { categories: [], items: [{ prefab: 'scenery:lantern', label: 'Lantern', category: 'props' }] },
          tools: [],
          gizmos: {},
          presentation: { minLogical: { w: 640, h: 360 } },
          dimension: '3d',
          view: 'fixed',
        },
      }),
    );
    await waitFor(() => expect(editorApi.getScenerySource).toHaveBeenCalledWith('game', 'main', 'build'));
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
        terrain: [],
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
        terrain: [],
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
    fireEvent.click(await screen.findByRole('button', { name: /^Play$/ }));
    fireEvent.click(screen.getByRole('button', { name: /^Menu$/ }));
    const pause = await screen.findByRole('dialog', { name: 'Paused' });
    fireEvent.click(within(pause).getByRole('button', { name: 'More' }));
    expect(await screen.findByRole('button', { name: 'Accessibility' })).toBeVisible();
  });

  it('requests a scenery placement before a playable build', async () => {
    editorApi.getDesignSnapshot.mockResolvedValue({
      rev: 0,
      buildId: editorApi.NO_BUILD_ID,
      doc: { schemaVersion: 1, globals: {}, entities: {} },
    });
    editorApi.getScenerySource.mockResolvedValue({
      scene: {
        version: 1,
        items: [],
        terrain: [],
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
    fireEvent.pointerDown(await screen.findByRole('button', { name: 'Tree' }), { pointerId: 1 });
    const canvas = await screen.findByLabelText('Editor canvas');
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 100, height: 100 } as DOMRect);
    fireEvent.pointerDown(canvas, { pointerId: 2, clientX: 50, clientY: 50 });
    fireEvent.pointerUp(canvas, { pointerId: 2, clientX: 50, clientY: 50 });
    await waitFor(() => expect(fallbackAdmission.admitJob).toHaveBeenCalledOnce());
    expect(editorApi.postTransaction).not.toHaveBeenCalled();
  });
  it('keeps a long terrain request within the builder field limit', async () => {
    editorApi.getDesignSnapshot.mockResolvedValue({
      rev: 0,
      buildId: editorApi.NO_BUILD_ID,
      doc: { schemaVersion: 1, globals: {}, entities: {} },
    });
    editorApi.getScenerySource.mockResolvedValue({
      scene: {
        version: 1,
        items: [],
        terrain: [],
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
            categories: [{ id: 'terrain', label: 'Terrain', kind: 'items' }],
            items: [{ prefab: 'scenery-band:path', label: 'Path', category: 'terrain' }],
          },
          tools: ['place'],
          gizmos: {},
          presentation: { minLogical: { w: 100, h: 100 } },
          dimension: '3d',
          view: 'fixed',
        },
      }),
    );
    fireEvent.pointerDown(await screen.findByRole('button', { name: 'Path' }), { pointerId: 1 });
    const canvas = await screen.findByLabelText('Editor canvas');
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 100, height: 100 } as DOMRect);
    fireEvent.pointerDown(canvas, { pointerId: 2, clientX: 0, clientY: 0 });
    for (let i = 1; i < 256; i++) fireEvent.pointerMove(canvas, { pointerId: 2, clientX: i / 3, clientY: i / 4 });
    fireEvent.pointerUp(canvas, { pointerId: 2, clientX: 100, clientY: 100 });
    await waitFor(() => expect(fallbackAdmission.admitJob).toHaveBeenCalledOnce());
    const request = fallbackAdmission.admitJob.mock.calls[0]![0];
    expect(request.plan.scope.included[0].length).toBeLessThanOrEqual(4000);
    expect(request.plan.tickets[0].acceptanceCriteria[0].length).toBeLessThanOrEqual(4000);
    expect(JSON.stringify(request.plan)).toContain('[1,1]');
  });

  it('requests a lighting change before a playable build', async () => {
    editorApi.getDesignSnapshot.mockResolvedValue({
      rev: 0,
      buildId: editorApi.NO_BUILD_ID,
      doc: { schemaVersion: 1, globals: {}, entities: {} },
    });
    editorApi.getScenerySource.mockResolvedValue({
      scene: {
        version: 1,
        items: [],
        terrain: [],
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
          palette: { categories: [{ id: 'light', label: 'Light', kind: 'panel' }], items: [] },
          tools: [],
          gizmos: {},
          presentation: { minLogical: { w: 100, h: 100 } },
          dimension: '3d',
          view: 'fixed',
        },
      }),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Cave' }));
    await waitFor(() => expect(fallbackAdmission.admitJob).toHaveBeenCalledOnce());
    expect(fallbackAdmission.admitJob.mock.calls[0]?.[0].plan.summary).toContain('lighting to cave');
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
        terrain: [],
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
        terrain: [],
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
