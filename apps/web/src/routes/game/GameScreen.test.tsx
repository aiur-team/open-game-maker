import { HD2D_FOREST_DEFAULTS } from '@gm/sdk/hd2d';
import { destroy, init } from '@noriginmedia/norigin-spatial-navigation';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { GameManifest, SceneDoc } from '@ogm/contracts/browser';
import { emptyScene } from '@ogm/design-log';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import {
  createMemoryRouter,
  MemoryRouter,
  Route,
  RouterProvider,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { OgmHost } from '../../app/testHook';
import { GameMenuProvider, useGameMenu } from '../../app/GameMenu';
import { App } from '../../app/App';
import { queryClient } from '../../app/query';
import { GlassEditorTopBar } from '../../components/glass';
import { bugContext } from '../../features/bug-report';
import type { Hd2dReport } from '../../features/editor/frame';
import * as gamepad from '../../lib/input/gamepad';
import { GamesScreen } from '../games/GamesScreen';
import { route as gameRoute } from './route';

type MockFrameState = {
  bridgeState: 'connecting' | 'ready' | 'error';
  dropped: number;
  firstFrame?: boolean;
  back?: { enabled: boolean; label?: string };
  manifest?: unknown;
  hd2d?: Hd2dReport;
  editorPanels?: Record<string, { visible: boolean; values?: Record<string, unknown> }>;
  error?: string;
  errorCode?: string;
  load?: { phase: 'boot' | 'ready' | 'stream'; loaded: number; total: number; done: boolean };
};

type MockMountOptions = {
  hostBack?: boolean;
  onRootRequest?(): void;
  onSaveWrite?(payload: { saveSchemaVersion: number; data: unknown }): void;
  onState?(state: MockFrameState): void;
  onLoadDone?(measurement: { ms: number; fetchedBytes: number; cachedBytes: number }): void;
  onLoadStalled?(measurement: { ms: number; fetchedBytes: number; cachedBytes: number }): void;
  onAudioStart?(): void;
  params?: Record<string, string>;
  replay?: { seed: number; maxEntries?: number };
};

const editorApi = vi.hoisted(() => ({
  NO_BUILD_ID: 'build_00000000000000000000000000',
  acquireLease: vi.fn(),
  getBuildDesign: vi.fn(),
  createPlaySnapshot: vi.fn(),
  getPlaySnapshot: vi.fn(),
  getEditorBaseline: vi.fn(),
  getDesignSnapshot: vi.fn(),
  getGame: vi.fn(),
  getFallbackPalette: vi.fn(),
  getEditorPreviews: vi.fn(),
  getEditorScene: vi.fn(),
  getEditorScenes: vi.fn(),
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
const capability = vi.hoisted(() => ({ creator: true }));
vi.mock('../../lib/api/capability', () => ({
  useCreatorCapability: () => capability.creator && session.capability === 'creator',
  useCapability: () => ({ data: { requireGameGrants: false } }),
}));

const host = vi.hoisted(() => {
  const controller = {
    applyDesign: vi.fn(),
    applyHd2d: vi.fn(),
    applyScene: vi.fn(),
    editorAction: vi.fn(),
    editorArena: vi.fn(),
    focusGame: vi.fn(),
    project: vi.fn(),
    back: vi.fn(),
    camera: vi.fn(),
    captureReplay: vi.fn().mockResolvedValue(undefined),
    dispose: vi.fn(),
    onEvent: vi.fn(() => vi.fn()),
    onArenaError: vi.fn(
      (
        callback: (failure: {
          phase: 'edit' | 'play' | 'reset' | 'close';
          operationId: string;
          message: string;
        }) => void,
      ) => {
        void callback;
        return vi.fn();
      },
    ),
    onArenaApplied: vi.fn((callback: (result: { phase: 'reset' | 'close'; operationId: string }) => void) => {
      void callback;
      return vi.fn();
    }),
    onPicked: vi.fn(() => vi.fn()),
    onSaveLoadError: vi.fn(() => vi.fn()),
    onSaveWrite: vi.fn((callback: (save: unknown) => void) => {
      void callback;
      return vi.fn();
    }),
    onScreen: vi.fn(() => vi.fn()),
    pick: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
    menuResume: vi.fn(),
    select: vi.fn(),
    sendRoomMessage: vi.fn(),
    setMode: vi.fn(),
    switchLiveMode: vi.fn().mockResolvedValue(undefined),
    setSettings: vi.fn(),
    setEditorMusicMuted: vi.fn(),
    validatePlacement: vi.fn().mockResolvedValue({ ok: true }),
    state: vi.fn(() => ({ bridgeState: 'connecting' as const, dropped: 0 })),
  };
  return {
    controller,
    hostOwnsGameAudio: vi.fn(() => false),
    mountGameFrame: vi.fn((options?: MockMountOptions) => {
      void options;
      return controller;
    }),
  };
});

vi.mock('../../features/editor/api', () => editorApi);
const useRealMap = vi.hoisted(() => ({
  enabled: false,
  flush: undefined as ((scene: string) => Promise<SceneDoc | null>) | undefined,
}));
// The persistent-route checks use a draft input, while live-edit checks exercise the real save and scene bridge.
vi.mock('../../features/editor/map/MapEditor', async (importOriginal) => {
  const { useEffect, useState } = await import('react');
  const { MapEditor: RealMapEditor } = await importOriginal<typeof import('../../features/editor/map/MapEditor')>();
  function DraftMap({ registerFlush, scene }: Parameters<typeof RealMapEditor>[0]) {
    const [draft, setDraft] = useState('original');
    useEffect(() => {
      const flush = useRealMap.flush;
      if (!flush || !registerFlush) return;
      registerFlush(() => flush(scene));
      return () => registerFlush(undefined);
    }, [registerFlush, scene]);
    return <input aria-label="Map draft" value={draft} onChange={(event) => setDraft(event.target.value)} />;
  }
  return {
    MapEditor: (props: Parameters<typeof RealMapEditor>[0]) =>
      useRealMap.enabled ? <RealMapEditor {...props} /> : <DraftMap {...props} />,
  };
});
/* The signed-in game maker who owns the default game; tests switch it to a player or another user. */
const session = vi.hoisted(() => ({
  userId: 'owner',
  capability: 'creator' as 'creator' | 'player',
  platformRole: 'none' as 'none' | 'qa',
  attested: true,
  meError: false,
}));
vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: session.userId } } }) }));
vi.mock('../admin/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../admin/api')>()),
  useAdminMe: () => ({
    data: { user: { id: session.userId }, capability: session.capability, platformRole: session.platformRole },
    attested: session.attested,
    isError: session.meError,
    refetch: vi.fn(),
  }),
}));
const branchList = vi.hoisted(() => ({ value: undefined as Array<{ id: string; name: string }> | undefined }));
const roomOverride = vi.hoisted(() => ({
  enabled: false,
  phase: 'playing' as 'playing' | 'editing',
  update: (paused: boolean): void => void paused,
  cancel: (): void => undefined,
  setConnected: (connected: boolean): void => void connected,
  session: { send: vi.fn() },
  handleGameMessage: vi.fn(),
}));
vi.mock('../../features/room/useRoomRuntime', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../features/room/useRoomRuntime')>();
  const React = await import('react');
  return {
    ...actual,
    useRoomRuntime: (options: Parameters<typeof actual.useRoomRuntime>[0]) => {
      if (!roomOverride.enabled) return actual.useRoomRuntime(options);
      roomOverride.cancel = () => options.cancelRoom?.();
      const [paused, setPaused] = React.useState(false);
      const [connected, setConnected] = React.useState(true);
      roomOverride.update = setPaused;
      roomOverride.setConnected = setConnected;
      const phase = roomOverride.phase;
      const snapshot = React.useMemo(
        () => ({
          status: connected ? 'connected' : 'connecting',
          phase,
          members: {},
          ...(paused ? { matchPause: { by: 'owner', name: 'Owner' } } : {}),
        }),
        [paused, connected, phase],
      );
      return {
        session: roomOverride.session,
        snapshot,
        handleGameMessage: roomOverride.handleGameMessage,
      };
    },
  };
});
vi.mock('../games/useBranches', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../games/useBranches')>()),
  useBranches: () => ({ data: branchList.value }),
}));
vi.mock('../../features/editor/frame', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../features/editor/frame')>()),
  ...host,
}));
const music = vi.hoisted(() => ({ set: vi.fn() }));
vi.mock('../../lib/sound', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/sound')>()),
  set: music.set,
}));
const preview = vi.hoisted(() => ({ mountSceneryPreview: vi.fn() }));
vi.mock('../../features/editor/scenery-preview', () => preview);
const fallbackAdmission = vi.hoisted(() => ({ admitJob: vi.fn() }));
vi.mock('../../features/scope-chat/admit', () => fallbackAdmission);

import { useDock } from '../../features/build-chat/dock';
import { GameScreen } from './GameScreen';

function arenaPlay() {
  return within(screen.getByRole('group', { name: 'Mode' })).getByRole('button', { name: 'Play' });
}

function GameMenuProbe() {
  const { controls, open, setOpen, globalOpen, setGlobalOpen } = useGameMenu();
  const navigate = useNavigate();
  return (
    <aside data-testid="game-menu-probe">
      {controls ? <span data-testid="menu-controls">{Object.keys(controls).join(',')}</span> : null}
      {controls?.editor ? (
        <GlassEditorTopBar
          {...controls.editor}
          resources={<button onClick={() => controls.editor?.onNavigate('/settings/energy')}>Resources</button>}
          onMenu={() => setOpen(!open)}
        />
      ) : (
        <button type="button" aria-label="Menu" onClick={() => setOpen(!open)} />
      )}
      <button type="button" aria-label="Global menu" onClick={() => setGlobalOpen(!globalOpen)} />
      <button type="button" aria-label="Open catalogue" onClick={() => navigate('/g/game/assets?mode=edit')} />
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

/* Every search the router showed, in order: a redirect can follow a URL that was only there for one render. */
const searchHistory: string[] = [];

function LocationProbe() {
  const { search } = useLocation();
  searchHistory.push(search);
  return <output data-testid="location-search">{search}</output>;
}

function CatalogueProbe() {
  const navigate = useNavigate();
  return (
    <div data-testid="catalogue-child">
      <button onClick={() => navigate(-1)}>Return to editor</button>
    </div>
  );
}

function renderGame(
  entry = '/g/game',
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  props: { holdingList?: boolean; onEntryReady?: () => void } = {},
) {
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <GameMenuProvider>
          <GameMenuProbe />
          <LocationProbe />
          <Routes>
            <Route path="/g/:gameId" element={<GameScreen {...props} />}>
              <Route path="versions" element={<div>Versions</div>} />
              <Route path="assets" element={<CatalogueProbe />} />
              <Route path="assets/scope" element={<div>Scope access page</div>} />
            </Route>
            <Route path="/all" element={<h1>Games destination</h1>} />
            <Route path="/settings/energy" element={<h1>Resources destination</h1>} />
          </Routes>
        </GameMenuProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function renderGameHistory(initialEntries: string[]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(
    [
      {
        path: '/g/:gameId',
        element: (
          <GameMenuProvider>
            <GameMenuProbe />
            <GameScreen />
          </GameMenuProvider>
        ),
        children: [{ path: 'versions', element: <h1>Versions</h1> }],
      },
    ],
    { initialEntries },
  );
  const result = render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { ...result, router };
}

async function readyPlayFrame(
  playMenuButton?: unknown,
  saves = false,
  tools: string[] = [],
  waitForSettings = true,
  capabilities: string[] = [],
  palette: GameManifest['palette'] = { categories: [], items: [] },
) {
  await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
  act(() => {
    host.mountGameFrame.mock.calls.at(-1)?.[0]?.onState?.({
      bridgeState: 'ready',
      dropped: 0,
      manifest: {
        id: 'cellar',
        sdk: '^1',
        title: 'Goblin Cellar',
        playMenuButton,
        inputs: { actions: {} },
        presentation: { orientation: 'any', minLogical: { w: 320, h: 180 }, fit: 'responsive' },
        view: 'main',
        dimension: '2d',
        capabilities,
        palette,
        tools,
        gizmos: {},
        saves,
        overrides: { aliases: {}, retired: [] },
      },
    });
  });
  if (waitForSettings) await waitFor(() => expect(host.controller.setSettings).toHaveBeenCalled());
}

beforeEach(() => {
  capability.creator = true;
  branchList.value = undefined;
  preview.mountSceneryPreview.mockReturnValue(host.controller);
  useDock.getState().reset();
  session.userId = 'owner';
  session.platformRole = 'none';
  session.capability = 'creator';
  session.attested = true;
  session.meError = false;
  editorApi.getGame.mockResolvedValue({ id: 'game', title: 'Goblin Cellar', ownerId: 'owner', canEdit: true });
  editorApi.requestDraftGrant.mockResolvedValue({ grant: 'test-grant' });
  editorApi.getFallbackPalette.mockResolvedValue({ mode: 'request', palette: { categories: [], items: [] } });
  editorApi.getEditorPreviews.mockResolvedValue({ previews: [] });
  editorApi.getEditorScenes.mockResolvedValue({ scenes: [] });
  editorApi.getEditorStage.mockResolvedValue({ stage: null });
  editorApi.getScenerySource.mockRejectedValue(new Error('unavailable'));
  editorApi.getPreviewDesign.mockResolvedValue({ rev: 0, doc: { schemaVersion: 1, globals: {}, entities: {} } });
  fallbackAdmission.admitJob.mockResolvedValue({ kind: 'accepted', jobId: 'job' });
  editorApi.getOptionalPublished.mockResolvedValue({ available: false });
  editorApi.getEditorBaseline.mockResolvedValue({ rev: 4, doc: { schemaVersion: 1, globals: {}, entities: {} } });
  editorApi.getBuildDesign.mockResolvedValue({
    rev: 0,
    buildId: 'build',
    doc: { schemaVersion: 1, globals: {}, entities: {} },
  });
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
  host.controller.switchLiveMode.mockReset().mockResolvedValue(undefined);
  host.controller.validatePlacement.mockReset().mockResolvedValue({ ok: true });
  host.hostOwnsGameAudio.mockReturnValue(false);
  music.set.mockClear();
});

afterEach(() => {
  cleanup();
  useRealMap.enabled = false;
  useRealMap.flush = undefined;
  sessionStorage.removeItem('ogm.away.game');
  Reflect.deleteProperty(document, 'visibilityState');
  roomOverride.enabled = false;
  roomOverride.phase = 'playing';
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete window.__ogmHost;
});

function mockPublishedBuild() {
  editorApi.getOptionalPublished.mockResolvedValue({ available: true, modified: true, value: { buildId: 'build' } });
}

describe('GameScreen', () => {
  it('sets the menu report context for the mounted build and clears it on exit', async () => {
    const view = renderGame();
    await waitFor(() => expect(bugContext()).toMatchObject({ gameId: 'game', buildHash: 'build' }));
    view.unmount();
    expect(bugContext()).toEqual({});
  });
  it('lets QA load the owner draft while keeping edit mode unavailable', async () => {
    const fetchSpy = vi.fn().mockResolvedValue(new Response('{}', { headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchSpy);
    session.userId = 'qa';
    session.platformRole = 'qa';
    editorApi.getGame.mockResolvedValue({ id: 'game', title: 'Goblin Cellar', ownerId: 'owner', canEdit: false });
    const { container } = renderGame('/g/game?mode=edit');
    await waitFor(() => expect(editorApi.getDesignSnapshot).toHaveBeenCalledWith('game', 'main'));
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledWith('/api/v1/games/game/play', expect.anything()));
    expect(container.querySelector('.edit-workspace-chat')).toBeNull();
    vi.unstubAllGlobals();
  });
  it('lets QA open the versions screen without edit access', async () => {
    session.userId = 'qa';
    session.platformRole = 'qa';
    editorApi.getGame.mockResolvedValue({ id: 'game', title: 'Goblin Cellar', ownerId: 'owner', canEdit: false });
    renderGame('/g/game/versions');
    expect(await screen.findByText('Versions', {}, { timeout: 5_000 })).toBeVisible();
  }, 15_000);
  it('shows the scope access page to a signed-in non-editor', async () => {
    session.userId = 'other';
    editorApi.getGame.mockResolvedValue({ id: 'game', title: 'Sample', ownerId: 'owner', canEdit: false });
    renderGame('/g/game/assets/scope');
    expect(await screen.findByText('Scope access page')).toBeVisible();
  });
  it('keeps the scope page reachable when the game design fails to load', async () => {
    editorApi.getDesignSnapshot.mockRejectedValue(new Error('offline'));
    renderGame('/g/game/assets/scope');
    await waitFor(() => expect(editorApi.getDesignSnapshot).toHaveBeenCalled());
    expect(await screen.findByText('Scope access page')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });
  it('offers retry instead of a blank scope page when account verification fails', async () => {
    session.meError = true;
    renderGame('/g/game/assets/scope');
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeVisible();
    expect(screen.queryByText('Scope access page')).toBeNull();
  });
  it('offers retry when account verification fails in the editor catalogue', async () => {
    session.meError = true;
    renderGame('/g/game/assets?mode=edit&add=1');
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeVisible();
    expect(screen.queryByTestId('catalogue-child')).toBeNull();
  });
  it('offers retry when account verification fails on the versions page', async () => {
    session.meError = true;
    renderGame('/g/game/versions');
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeVisible();
    expect(screen.queryByText('Versions')).toBeNull();
  });
  it('does not render a game error over an accessible child page', async () => {
    editorApi.getDesignSnapshot.mockRejectedValue(new Error('offline'));
    const { container } = renderGame('/g/game/versions');
    expect(await screen.findByText('Versions')).toBeVisible();
    await waitFor(() => expect(editorApi.getDesignSnapshot).toHaveBeenCalled());
    await waitFor(() => expect(container.querySelector('.screen-error')).toBeNull());
  });
  it('does not reuse another account’s cached edit access', async () => {
    session.userId = 'other';
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(['game', 'game', 'owner', undefined], { id: 'game', title: 'Goblin Cellar', canEdit: true });
    editorApi.getGame.mockImplementation(() => new Promise(() => {}));
    const { container } = renderGame('/g/game?mode=edit', client);
    await waitFor(() => expect(editorApi.getGame).toHaveBeenCalled());
    expect(container.querySelector('[data-edit-frame]')).toBeNull();
    expect(container.querySelector('.edit-workspace-chat')).toBeNull();
  });
  it('does not enter edit mode for a player following an edit link', async () => {
    capability.creator = false;
    const { container } = renderGame('/g/game?mode=edit');
    await screen.findByTestId('menu-controls');
    expect(container.querySelector('.edit-workspace-chat')).toBeNull();
    expect(container.querySelector('[data-edit-frame]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Ask for a change' })).toBeNull();
  });
  it('does not record play when opening a nested screen', async () => {
    const fetchSpy = vi.fn().mockResolvedValue(new Response('{}', { headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchSpy);
    renderGame('/g/game/versions');
    await screen.findByText('Versions');
    await waitFor(() => expect(editorApi.getGame).toHaveBeenCalled());
    expect(fetchSpy).not.toHaveBeenCalledWith('/api/v1/games/game/play', expect.anything());
    vi.unstubAllGlobals();
  });

  it('keeps play-only users out of edit mode and disables edit actions', async () => {
    editorApi.getGame.mockResolvedValue({ id: 'game', title: 'Goblin Cellar', canEdit: false });
    renderGame('/g/game?mode=edit');
    await readyPlayFrame();
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ask for a change' })).toBeDisabled();
    expect(host.controller.setMode).not.toHaveBeenCalledWith('edit');
  });
  it('plays the published build and ignores a draft link for a player', async () => {
    session.capability = 'player';
    editorApi.getGame.mockResolvedValue({ id: 'game', title: 'Goblin Cellar', ownerId: 'other', visibility: 'listed' });
    editorApi.getOptionalPublished.mockResolvedValue({
      available: true,
      modified: true,
      value: { buildId: 'published' },
    });
    editorApi.getBuildDesign.mockResolvedValue({
      rev: 0,
      buildId: 'published',
      doc: { schemaVersion: 1, globals: {}, entities: {} },
    });
    renderGame('/g/game?build=draft');
    await waitFor(() => expect(editorApi.getBuildDesign).toHaveBeenCalledWith('game', 'published'));
    await waitFor(() =>
      expect(host.mountGameFrame).toHaveBeenCalledWith(expect.objectContaining({ buildId: 'published' })),
    );
    expect(editorApi.getOptionalPublished).toHaveBeenCalledTimes(1);
    expect(editorApi.getBuildDesign).not.toHaveBeenCalledWith('game', 'draft');
    expect(editorApi.getDesignSnapshot).not.toHaveBeenCalled();
    expect(editorApi.requestDraftGrant).not.toHaveBeenCalled();
  });

  it('does not duplicate the published lookup while stale design refreshes on a revisit', async () => {
    session.capability = 'player';
    editorApi.getGame.mockResolvedValue({ id: 'game', title: 'Goblin Cellar', ownerId: 'other', visibility: 'listed' });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 } } });
    client.setQueryData(['design', 'game', 'main', 'owner', undefined, false, false], {
      snapshot: { rev: 0, buildId: 'old-build', doc: { schemaVersion: 1, globals: {}, entities: {} } },
      release: { available: false },
    });
    let finish!: (value: { available: false }) => void;
    editorApi.getOptionalPublished.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    renderGame('/g/game', client);
    await waitFor(() => expect(editorApi.getOptionalPublished).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
    expect(editorApi.getOptionalPublished).toHaveBeenCalledTimes(1);
    await act(async () => finish({ available: false }));
  });

  it('reuses the published result with a fresh cached design on revisit', async () => {
    session.capability = 'player';
    editorApi.getGame.mockResolvedValue({ id: 'game', title: 'Goblin Cellar', ownerId: 'other', visibility: 'listed' });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 } } });
    client.setQueryData(['design', 'game', 'main', 'owner', undefined, false, false], {
      snapshot: { rev: 0, buildId: 'build', doc: { schemaVersion: 1, globals: {}, entities: {} } },
      release: { available: false },
    });
    renderGame('/g/game', client);
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
    expect(editorApi.getOptionalPublished).not.toHaveBeenCalled();
  });

  it('does not substitute a published build for an inaccessible slice build', async () => {
    session.capability = 'player';
    editorApi.getGame.mockResolvedValue({ id: 'game', title: 'Goblin Cellar', ownerId: 'other', visibility: 'listed' });
    editorApi.getOptionalPublished.mockResolvedValue({
      available: true,
      modified: true,
      value: { buildId: 'published' },
    });
    editorApi.getBuildDesign.mockResolvedValue({
      rev: 0,
      buildId: 'published',
      doc: { schemaVersion: 1, globals: {}, entities: {} },
    });
    renderGame('/g/game?mode=play&build=draft&slice=1');
    await waitFor(() => expect(editorApi.getBuildDesign).toHaveBeenCalledWith('game', 'published'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible());
    expect(screen.getByRole('button', { name: 'Try again' })).toHaveClass('ogm-glass-button', 'ogm-tone-go');
    expect(host.mountGameFrame).not.toHaveBeenCalled();
  });

  it('does not restore a player save when a slice has no scenario', async () => {
    renderGame('/g/game?mode=play&slice=1');
    await readyPlayFrame(undefined, true);
    expect(host.mountGameFrame.mock.calls.at(-1)?.[0]).not.toHaveProperty('startupRestore');
    act(() => host.mountGameFrame.mock.calls.at(-1)?.[0]?.onSaveWrite?.({ saveSchemaVersion: 1, data: {} }));
    expect(host.controller.onSaveWrite).not.toHaveBeenCalled();
    expect(editorApi.getOptionalSaves).not.toHaveBeenCalled();
    expect(editorApi.putSave).not.toHaveBeenCalled();
  });

  it('starts the play check Back walk at the title instead of restoring the game it just played', async () => {
    renderGame('/g/game?mode=play&test=1&fresh=1');
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
    expect(host.mountGameFrame.mock.calls.at(-1)?.[0]).not.toHaveProperty('startupRestore');
  });

  it('keeps slice save isolation after room navigation', async () => {
    roomOverride.enabled = true;
    renderGame('/g/game?mode=play&slice=1&room=room-1');
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
    act(() => roomOverride.cancel());
    await waitFor(() => expect(screen.getByTestId('location-search')).toHaveTextContent('?mode=play&slice=1'));
    await readyPlayFrame(undefined, true);
    expect(host.mountGameFrame.mock.calls.at(-1)?.[0]).not.toHaveProperty('startupRestore');
    expect(editorApi.getOptionalSaves).not.toHaveBeenCalled();
  });

  it('plays a granted coming-soon game from its main build', async () => {
    session.capability = 'player';
    editorApi.getGame.mockResolvedValue({
      id: 'game',
      title: 'Goblin Cellar',
      ownerId: 'other',
      visibility: 'private',
      releaseState: 'coming_soon',
    });
    renderGame('/g/game?v=private-branch&build=another-build');
    await waitFor(() => expect(editorApi.getDesignSnapshot).toHaveBeenCalledWith('game', 'main'));
    await waitFor(() =>
      expect(host.mountGameFrame).toHaveBeenCalledWith(
        expect.objectContaining({ buildId: 'build', draftGrant: 'test-grant' }),
      ),
    );
    expect(editorApi.getDesignSnapshot).not.toHaveBeenCalledWith('game', 'private-branch');
    expect(editorApi.getBuildDesign).not.toHaveBeenCalledWith('game', 'another-build');
  });

  it('does not render edit controls from an unverified cached role', async () => {
    session.attested = false;
    const { container } = renderGame('/g/game?mode=edit');
    await waitFor(() => expect(editorApi.getGame).toHaveBeenCalled());
    expect(container.querySelector('.game-screen.is-editing')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Play' })).toBeNull();
  });

  it('keeps editing controls hidden until ownership is confirmed', async () => {
    let resolveGame!: (value: { id: string; title: string; ownerId: string; canEdit: boolean }) => void;
    editorApi.getGame.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveGame = resolve;
        }),
    );
    const { container } = renderGame('/g/game?mode=edit');
    await waitFor(() => expect(editorApi.getGame).toHaveBeenCalled());
    expect(container.querySelector('.game-screen.is-editing')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Play' })).toBeNull();
    await act(async () => resolveGame({ id: 'game', title: 'Goblin Cellar', ownerId: 'owner', canEdit: true }));
    await waitFor(() => expect(container.querySelector('.game-screen.is-editing')).toBeVisible());
    expect(within(screen.getByRole('group', { name: 'Mode' })).getByRole('button', { name: 'Play' })).toBeVisible();
  });

  it('reconnects with a replacement draft grant after authorization changes', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderGame('/g/game', client);
    await waitFor(() =>
      expect(host.mountGameFrame).toHaveBeenCalledWith(expect.objectContaining({ draftGrant: 'test-grant' })),
    );
    editorApi.requestDraftGrant.mockResolvedValue({ grant: 'replacement-grant' });
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['draft-grant', 'game', 'build'] });
    });
    await waitFor(() =>
      expect(host.mountGameFrame).toHaveBeenCalledWith(expect.objectContaining({ draftGrant: 'replacement-grant' })),
    );
  });
  it('includes the running build id in player bug reports', async () => {
    mockPublishedBuild();
    const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      void input;
      void init;
      return new Response(JSON.stringify({ reportId: 'r1', signature: 's', route: 'platform' }), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchSpy);
    editorApi.getGame.mockResolvedValue({ id: 'game', title: 'Goblin Cellar', ownerId: 'another-player' });
    renderGame();
    await readyPlayFrame();
    await waitFor(() => expect(host.mountGameFrame.mock.calls.at(-1)?.[0]).toMatchObject({ buildId: 'build' }));

    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.click(screen.getByRole('button', { name: 'Report a bug' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Describe the issue' }), {
      target: { value: 'The door is stuck' },
    });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() => expect(fetchSpy).toHaveBeenCalledWith('/api/v1/reports', expect.anything()));
    const request = fetchSpy.mock.calls.find(([url]) => url === '/api/v1/reports')?.[1] as RequestInit | undefined;
    expect(JSON.parse(String(request?.body))).toMatchObject({ gameId: 'game', buildHash: 'build' });
    vi.unstubAllGlobals();
  });

  it('attaches a snapshot link of the moment to a bug report', async () => {
    mockPublishedBuild();
    const fetchSpy = vi.fn(
      async () =>
        new Response(JSON.stringify({ reportId: 'r1', signature: 's', route: 'platform' }), {
          status: 201,
          headers: { 'content-type': 'application/json' },
        }),
    );
    vi.stubGlobal('fetch', fetchSpy);
    const save = { saveSchemaVersion: 2, data: { room: 4 } };
    const captureSave = vi.fn(async () => save);
    Object.assign(host.controller, { captureSave });
    editorApi.createPlaySnapshot.mockResolvedValue({ id: 'snap_1', gameId: 'game', buildId: 'build' });
    editorApi.getGame.mockResolvedValue({ id: 'game', title: 'Goblin Cellar', ownerId: 'another-player' });
    try {
      renderGame();
      await readyPlayFrame();
      fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
      fireEvent.click(screen.getByRole('button', { name: 'Report a bug' }));
      fireEvent.change(screen.getByRole('textbox', { name: 'Describe the issue' }), {
        target: { value: 'The door is stuck' },
      });
      await waitFor(() => expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled());
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));

      await waitFor(() => expect(fetchSpy).toHaveBeenCalledWith('/api/v1/reports', expect.anything()));
      expect(editorApi.createPlaySnapshot).toHaveBeenCalledWith('game', {
        buildId: 'build',
        name: 'Bug: The door is stuck',
        save,
      });
      const request = (fetchSpy.mock.calls as unknown as [string, RequestInit][]).find(
        ([url]) => url === '/api/v1/reports',
      )?.[1];
      expect(JSON.parse(String(request?.body)).text).toContain(
        `Snapshot: ${window.location.origin}/g/game?build=build&snapshot=snap_1`,
      );
    } finally {
      Reflect.deleteProperty(host.controller, 'captureSave');
      vi.unstubAllGlobals();
    }
  });

  it('shares a link to this moment from the menu', async () => {
    mockPublishedBuild();
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { ...navigator, share: undefined, clipboard: { writeText } });
    const save = { saveSchemaVersion: 2, data: { room: 4 } };
    Object.assign(host.controller, { captureSave: vi.fn(async () => save) });
    editorApi.createPlaySnapshot.mockResolvedValue({ id: 'snap_2', gameId: 'game', buildId: 'build' });
    try {
      renderGame();
      await readyPlayFrame();
      fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
      fireEvent.click(screen.getAllByRole('button', { name: 'Share this moment' })[0]!);
      await waitFor(() =>
        expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/g/game?build=build&snapshot=snap_2`),
      );
      expect(editorApi.createPlaySnapshot).toHaveBeenCalledWith(
        'game',
        expect.objectContaining({ buildId: 'build', name: expect.stringMatching(/^Goblin Cellar · /u), save }),
      );
    } finally {
      Reflect.deleteProperty(host.controller, 'captureSave');
      vi.unstubAllGlobals();
    }
  });

  it('opens a snapshot link with its payload and keeps the player saves out of it', async () => {
    const save = { saveSchemaVersion: 1, data: { room: 4 } };
    editorApi.getPlaySnapshot.mockResolvedValue({ id: 'snap_3', save });
    renderGame('/g/game?mode=play&snapshot=snap_3');
    await readyPlayFrame(undefined, true);
    const options = host.mountGameFrame.mock.calls.at(-1)?.[0] as unknown as {
      startupRestore?: (manifest: unknown) => Promise<unknown>;
    };
    await act(async () => {
      await expect(options.startupRestore?.({ saves: true })).resolves.toEqual(save);
    });
    expect(editorApi.getPlaySnapshot).toHaveBeenCalledWith('game', 'snap_3');
    act(() => host.mountGameFrame.mock.calls.at(-1)?.[0]?.onSaveWrite?.({ saveSchemaVersion: 1, data: {} }));
    expect(host.controller.onSaveWrite).not.toHaveBeenCalled();
    expect(editorApi.getOptionalSaves).not.toHaveBeenCalled();
    expect(editorApi.putSave).not.toHaveBeenCalled();
    await waitFor(() => expect(window.__ogmSnapshot).toEqual({ id: 'snap_3', state: 'restored' }));
  });

  it('shapes the edit preview like the window, with no orientation buttons', async () => {
    const { container } = renderGame('/g/game?mode=edit');
    await waitFor(() => expect(container.querySelector('.edit-workspace-chat aiur-composer')).not.toBeNull());
    expect(
      within(screen.getByRole('toolbar', { name: 'Tools' })).getByRole('button', { name: 'Scenes' }),
    ).toBeDisabled();
    expect(container.querySelector('.game-stage-area')?.hasAttribute('data-edit-frame')).toBe(true);
    expect(screen.queryByRole('group', { name: 'Game orientation' })).toBeNull();
    expect(screen.queryByRole('button', { name: /(Wide|Vertical) game/ })).toBeNull();
    expect(container.querySelector('.game-stage .game-frame')).not.toBeNull();
  });

  it('restores a returned asset picker and consumes only its navigation parameters', async () => {
    mockPublishedBuild();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        if (String(input).endsWith('/assets/allowlist')) return Response.json({ assets: [] });
        return Response.json({});
      }),
    );
    renderGame('/g/game?mode=edit&v=main&scene=map&assetPicker=scene.music');
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
    act(() => {
      host.mountGameFrame.mock.calls.at(-1)?.[0]?.onState?.({
        bridgeState: 'ready',
        dropped: 0,
        hd2d: {
          doc: {
            version: 1,
            lighting: {
              ambient: { color: '#ffffff', intensity: 1 },
              shafts: {
                direction: 1.1,
                color: '#ffd77a',
                intensity: 0.4,
                count: 5,
                cycle: 8,
                chance: 0.8,
                when: { weather: ['clear'] },
              },
            },
            focus: { mode: 'depthBands', target: 'player', smoothing: 0.15, strength: 0.6, range: 0.25 },
            atmosphere: {},
            particles: { emitters: [], wind: { direction: [1, 0, 0], strength: 1, seed: 1 } },
          },
        },
        manifest: {
          id: 'cellar',
          sdk: '^1',
          title: 'Goblin Cellar',
          inputs: { actions: {} },
          presentation: { orientation: 'any', minLogical: { w: 320, h: 180 }, fit: 'responsive' },
          view: 'main',
          dimension: '2d',
          capabilities: [],
          palette: { categories: [], items: [] },
          tools: ['select'],
          gizmos: {},
          saves: false,
          overrides: { aliases: {}, retired: [] },
          controls: [
            {
              id: 'scene.music',
              label: 'Music',
              scope: 'global',
              path: '/globals/scene.music',
              widget: { kind: 'asset', assetKind: 'music' },
              default: { id: 't3:game/default' },
            },
          ],
        },
      });
    });
    await waitFor(() => expect(document.querySelector('.ogm-editor-picker[aria-label="Music"]')).not.toBeNull());
    await waitFor(() => expect(screen.getByTestId('location-search')).not.toHaveTextContent('assetPicker'));
    expect(screen.getByTestId('location-search')).toHaveTextContent('?mode=edit&v=main&scene=map');
    const mapDraft = screen.getByRole('textbox', { name: 'Map draft' });
    fireEvent.change(mapDraft, { target: { value: 'unsaved map' } });
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.click(screen.getByRole('button', { name: 'Detailed lighting' }));
    expect(mapDraft).not.toBeVisible();
    const lightingDraft = screen.getByRole('slider', { name: 'Brightness' });
    fireEvent.change(lightingDraft, { target: { value: '0.6' } });
    host.controller.setMode.mockClear();
    host.controller.pause.mockClear();
    host.controller.resume.mockClear();
    const editorUnderlay = document.querySelector('[data-game-underlay]')!;
    expect(editorUnderlay).toBeVisible();
    const openCatalogue = screen.getByRole('button', { name: 'Add from the catalogue' });
    fireEvent.click(screen.getByRole('button', { name: 'Search assets' }));
    expect(screen.getByRole('dialog', { name: 'Map' })).toBeInTheDocument();
    fireEvent.click(openCatalogue);
    expect(await screen.findByTestId('catalogue-child')).toBeVisible();
    expect(screen.queryByRole('dialog', { name: 'Map' })).toBeNull();
    expect(document.querySelector('.editor-asset-picker')).toBeNull();
    expect(document.querySelector('[data-game-underlay]')).toHaveAttribute('inert');
    expect(editorUnderlay).not.toBeVisible();
    expect(screen.queryByRole('dialog', { name: 'Detailed lighting' })).toBeNull();
    expect(document.querySelector('.game-screen.is-editing')).not.toBeNull();
    expect(screen.getByTestId('location-search')).toHaveTextContent('mode=edit');
    expect(screen.getByTestId('location-search')).toHaveTextContent('v=main');
    expect(lightingDraft).toHaveValue('0.6');
    expect(mapDraft).toHaveValue('unsaved map');
    expect(host.controller.setMode).toHaveBeenLastCalledWith('edit');
    expect(host.controller.pause).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Return to editor' }));
    expect(editorUnderlay).toBeVisible();
    expect(screen.queryByRole('dialog', { name: 'Map' })).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Map draft' })).toHaveValue('unsaved map');
    expect(host.controller.setMode).toHaveBeenLastCalledWith('play');
    expect(host.controller.resume).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.click(screen.getByRole('button', { name: 'Detailed lighting' }));
    expect(screen.getByRole('slider', { name: 'Brightness' })).toHaveValue('0.6');
  });

  it.each([
    ['a player-only owner', 'player', 'owner'],
    ["a game maker on another maker's game", 'creator', 'another-maker'],
  ] as const)('keeps %s out of the editor, even from an edit link', async (_who, capability, ownerId) => {
    mockPublishedBuild();
    session.capability = capability;
    editorApi.getGame.mockResolvedValue({ id: 'game', title: 'Goblin Cellar', ownerId });
    const { container } = renderGame('/g/game?mode=edit');
    await waitFor(() => expect(container.querySelector('.game-screen.is-playing')).toBeInTheDocument());
    await readyPlayFrame();
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    expect(screen.getAllByRole('button', { name: 'Leave game' })[0]).toBeVisible();
    if (capability === 'player') {
      expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Ask for a change' })).toBeNull();
    } else {
      expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Ask for a change' })).toBeDisabled();
    }
    expect(container.querySelector('.edit-workspace-chat')).toBeNull();
  });

  it('leaves the play view unshaped by the edit preview', () => {
    const { container } = renderGame('/g/game');
    expect(container.querySelector('.game-stage-area')?.hasAttribute('data-edit-frame')).toBe(false);
  });

  it('saves the Demo setting for the game editor', async () => {
    let demo = false;
    editorApi.getGame.mockImplementation(async () => ({
      id: 'game',
      title: 'Goblin Cellar',
      ownerId: 'owner',
      canEdit: true,
      demo,
    }));
    const fetchSpy = vi.fn().mockImplementation(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') demo = (JSON.parse(String(init.body)) as { demo: boolean }).demo;
      return new Response('{}', { headers: { 'content-type': 'application/json' } });
    });
    vi.stubGlobal('fetch', fetchSpy);
    try {
      renderGame('/g/game?mode=edit');
      await waitFor(() => expect(editorApi.getGame).toHaveBeenCalled());
      fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Demo' }));
      await waitFor(() => expect(demo).toBe(true));
      expect(
        fetchSpy.mock.calls
          .filter(([, init]) => init?.method === 'PATCH')
          .map(([, init]) => JSON.parse(String(init?.body))),
      ).toEqual([{ demo: true }]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([
    ['released', 'coming_soon'],
    ['coming_soon', 'released'],
  ] as const)('changes Coming Soon from %s to %s for a release manager', async (initial, expected) => {
    editorApi.getGame.mockResolvedValue({
      id: 'game',
      title: 'Goblin Cellar',
      ownerId: 'owner',
      canEdit: true,
      canManageRelease: true,
      releaseState: initial,
    });
    const fetchSpy = vi.fn().mockResolvedValue(new Response('{}', { headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchSpy);
    try {
      renderGame('/g/game?mode=edit');
      await waitFor(() => expect(editorApi.getGame).toHaveBeenCalled());
      fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Coming Soon' }));
      await waitFor(() =>
        expect(fetchSpy).toHaveBeenCalledWith(
          '/api/v1/games/game',
          expect.objectContaining({
            method: 'PATCH',
            body: JSON.stringify({ releaseState: expected, preserveVisibility: true }),
          }),
        ),
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('does not offer an AI asset preference in the edit menu', async () => {
    editorApi.getGame.mockResolvedValue({
      id: 'game',
      title: 'Goblin Cellar',
      canEdit: true,
    });
    renderGame('/g/game?mode=edit');
    await waitFor(() => expect(editorApi.getGame).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    expect(await screen.findByRole('button', { name: 'Demo' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /AI-generated assets/i })).not.toBeInTheDocument();
  });

  it('offers icon-only mode controls and keeps editor actions in the menu', async () => {
    const { container } = renderGame('/g/game?mode=edit');
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
    expect(container.querySelector('.play-bar')).not.toBeInTheDocument();
    const modes = within(screen.getByRole('group', { name: 'Mode' }));
    const play = modes.getByRole('button', { name: 'Play' });
    expect(play.textContent).toBe('');
    expect(modes.getByRole('button', { name: 'Edit' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Back to games' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    expect(screen.getByRole('button', { name: 'Games' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Ask for a change' })).toBeVisible();
    fireEvent.click(within(screen.getByRole('group', { name: 'Menu' })).getByRole('button', { name: 'Play' }));
    await waitFor(() => expect(container.querySelector('.game-screen.is-playing')).toBeVisible());
  });
  it('enters edit-paused mode and returns to play without remounting a live-edit game', async () => {
    const { container } = renderGame('/g/game?mode=edit');
    await readyPlayFrame(undefined, false, [], false, ['live-edit']);
    await waitFor(() => expect(host.controller.switchLiveMode).toHaveBeenCalledWith('edit'));
    expect(host.controller.pause).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole('group', { name: 'Mode' })).getByRole('button', { name: 'Play' }));
    await waitFor(() => expect(container.querySelector('.game-screen.is-playing')).toBeVisible());
    await waitFor(() => expect(host.controller.switchLiveMode).toHaveBeenCalledWith('play'));
    fireEvent.click(within(screen.getByRole('group', { name: 'Mode' })).getByRole('button', { name: 'Edit' }));
    await waitFor(() => expect(container.querySelector('.game-screen.is-editing')).toBeVisible());
    expect(host.mountGameFrame).toHaveBeenCalledTimes(1);
    expect(host.controller.dispose).not.toHaveBeenCalled();
    expect(host.controller.pause).not.toHaveBeenCalled();
  });
  it('acquires only the live editor lease when opening an Edit link', async () => {
    let acknowledgeEdit!: () => void;
    host.controller.switchLiveMode.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          acknowledgeEdit = resolve;
        }),
    );
    renderGame('/g/game?mode=edit');
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
    expect(editorApi.acquireLease).not.toHaveBeenCalled();

    await readyPlayFrame(undefined, false, [], false, ['live-edit']);
    await waitFor(() => expect(host.controller.switchLiveMode).toHaveBeenCalledWith('edit'));
    expect(editorApi.acquireLease).not.toHaveBeenCalled();

    await act(async () => acknowledgeEdit());

    await waitFor(() => expect(editorApi.openTransactionStream).toHaveBeenCalledWith('game', 'main', 4));
    expect(editorApi.acquireLease).toHaveBeenCalledOnce();
    expect(editorApi.releaseLease).not.toHaveBeenCalled();
  });
  it('retains the live frame and editor lease across a same-build design refresh', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container } = renderGame('/g/game?mode=play', client);
    await readyPlayFrame(undefined, false, [], false, ['live-edit']);
    const mode = within(screen.getByRole('group', { name: 'Mode' }));
    fireEvent.click(mode.getByRole('button', { name: 'Edit' }));
    await waitFor(() => expect(editorApi.openTransactionStream).toHaveBeenCalledWith('game', 'main', 4));

    const doc = { schemaVersion: 1, globals: { speed: 3 }, entities: {} };
    editorApi.getDesignSnapshot.mockResolvedValue({ rev: 5, buildId: 'build', doc });
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['design', 'game'] });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(host.mountGameFrame).toHaveBeenCalledTimes(1);
    expect(editorApi.acquireLease).toHaveBeenCalledTimes(1);
    expect(editorApi.releaseLease).not.toHaveBeenCalled();

    fireEvent.click(within(screen.getByRole('group', { name: 'Mode' })).getByRole('button', { name: 'Play' }));
    await waitFor(() => expect(container.querySelector('.game-screen.is-playing')).toBeVisible());
    expect(host.controller.switchLiveMode).toHaveBeenLastCalledWith('play');
    expect(host.controller.dispose).not.toHaveBeenCalled();

    editorApi.getDesignSnapshot.mockResolvedValue({ rev: 5, buildId: 'new-build', doc });
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['design', 'game'] });
    });
    await waitFor(() =>
      expect(host.mountGameFrame).toHaveBeenCalledWith(expect.objectContaining({ buildId: 'new-build' })),
    );
    expect(host.controller.dispose).toHaveBeenCalledOnce();
  });
  it('persists a save emitted on live resume behind any write already in flight', async () => {
    const subscribers = new Set<(save: unknown) => void>();
    await host.controller.onSaveWrite.withImplementation(
      (callback) => {
        subscribers.add(callback);
        return vi.fn(() => {
          subscribers.delete(callback);
        });
      },
      async () => {
        editorApi.getOptionalSaves.mockResolvedValue({ available: true, value: { slots: [] } });
        let finishWrite!: () => void;
        const firstWrite = new Promise<void>((resolve) => {
          finishWrite = resolve;
        });
        editorApi.putSave.mockResolvedValue({ revision: 2 }).mockReturnValueOnce(firstWrite);
        const { container } = renderGame('/g/game?mode=play');
        await readyPlayFrame(undefined, true, [], false, ['live-edit']);
        await waitFor(() => expect(subscribers.size).toBe(2));

        const emitSave = (room: string) => {
          for (const callback of subscribers) callback({ saveSchemaVersion: 1, data: { room } });
        };
        emitSave('crypt');
        await waitFor(() => expect(editorApi.putSave).toHaveBeenCalledTimes(1));

        const mode = () => within(screen.getByRole('group', { name: 'Mode' }));
        fireEvent.click(mode().getByRole('button', { name: 'Edit' }));
        await waitFor(() => expect(container.querySelector('.game-screen.is-editing')).toBeVisible());
        host.controller.switchLiveMode.mockImplementationOnce(async () => emitSave('vault'));
        fireEvent.click(mode().getByRole('button', { name: 'Play' }));
        await waitFor(() => expect(container.querySelector('.game-screen.is-playing')).toBeVisible());
        expect(editorApi.putSave).toHaveBeenCalledTimes(1);

        finishWrite();
        await waitFor(() =>
          expect(editorApi.putSave).toHaveBeenLastCalledWith(
            'game',
            'auto',
            { saveSchemaVersion: 1, data: { room: 'vault' } },
            undefined,
            { branch: 'main', buildId: 'build' },
          ),
        );
      },
    );
  });
  it('keeps the mode switch and saved scene through an acknowledged Edit to Play to Edit round trip', async () => {
    const scene: SceneDoc = {
      schemaVersion: 1,
      game: 'game',
      scene: 'room',
      packAdapter: 'test',
      layers: { objects: { kind: 'objects', order: 0 } },
      objects: { goblin: { asset: 'goblin', layer: 'objects', pose: { x: 2, y: 3 } } },
      hd2d: {},
    };
    let acknowledgePlay!: () => void;
    host.controller.switchLiveMode.mockImplementation((next: string) =>
      next === 'play' ? new Promise<void>((resolve) => (acknowledgePlay = resolve)) : Promise.resolve(),
    );
    useRealMap.flush = vi.fn().mockResolvedValue(scene);
    const { container } = renderGame('/g/game?mode=edit&scene=room');
    await readyPlayFrame(undefined, false, [], false, ['live-edit']);
    await screen.findByRole('textbox', { name: 'Map draft' });
    const mode = within(screen.getByRole('group', { name: 'Mode' }));

    fireEvent.click(mode.getByRole('button', { name: 'Play' }));
    await waitFor(() => expect(host.controller.switchLiveMode).toHaveBeenCalledWith('play'));
    expect(host.controller.applyScene).toHaveBeenCalledWith(scene);
    expect(screen.getByTestId('location-search')).toHaveTextContent('mode=edit');
    expect(mode.getByRole('button', { name: 'Edit' })).toHaveAttribute('aria-pressed', 'true');

    await act(async () => acknowledgePlay());
    await waitFor(() => expect(container.querySelector('.game-screen.is-playing')).toBeVisible());
    expect(screen.getByRole('group', { name: 'Mode' })).toBeVisible();
    expect(mode.getByRole('button', { name: 'Play' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(mode.getByRole('button', { name: 'Edit' }));
    await waitFor(() => expect(container.querySelector('.game-screen.is-editing')).toBeVisible());
    expect(host.controller.applyScene).toHaveBeenLastCalledWith(scene);
    expect(host.mountGameFrame).toHaveBeenCalledTimes(1);
    expect(host.controller.dispose).not.toHaveBeenCalled();
  });
  it.each([true, false])('waits for live scene saves before a header exit (saved: %s)', async (saved) => {
    let finishSave!: () => void;
    useRealMap.flush = vi.fn(
      () =>
        new Promise<null>((resolve, reject) => {
          finishSave = () => (saved ? resolve(null) : reject(new Error('save failed')));
        }),
    );
    renderGame('/g/game?mode=edit&scene=room');
    await readyPlayFrame(undefined, false, [], false, ['live-edit']);
    await screen.findByRole('textbox', { name: 'Map draft' });

    fireEvent.click(screen.getByRole('button', { name: 'Resources' }));
    await waitFor(() => expect(useRealMap.flush).toHaveBeenCalledWith('room'));
    expect(screen.queryByRole('heading', { name: 'Resources destination' })).toBeNull();
    expect(within(screen.getByRole('group', { name: 'Mode' })).getByRole('button', { name: 'Play' })).toBeDisabled();
    expect(host.controller.dispose).not.toHaveBeenCalled();

    await act(async () => finishSave());
    if (saved) {
      expect(await screen.findByRole('heading', { name: 'Resources destination' })).toBeVisible();
      expect(host.controller.dispose).toHaveBeenCalled();
    } else {
      expect(screen.getByRole('textbox', { name: 'Map draft' })).toBeVisible();
      expect(host.controller.dispose).not.toHaveBeenCalled();
      expect(within(screen.getByRole('group', { name: 'Mode' })).getByRole('button', { name: 'Play' })).toBeEnabled();
    }
  });
  it('keeps a failed live editor transaction when a header exit cannot save it', async () => {
    editorApi.postTransaction.mockResolvedValue({ ok: false, kind: 'failure', status: 503, message: 'offline' });
    const { container } = renderGame('/g/game?mode=edit');
    await readyPlayFrame(undefined, false, ['place'], false, ['live-edit'], {
      categories: [{ id: 'actors', label: 'Actors', kind: 'items' }],
      items: [{ prefab: 'skeleton', label: 'Skeleton', category: 'actors' }],
    });
    const place = within(await screen.findByRole('toolbar', { name: 'Tools' })).getByRole('button', { name: 'Place' });
    await waitFor(() => expect(place).toBeEnabled());
    fireEvent.click(place);
    fireEvent.pointerDown(await screen.findByRole('button', { name: 'Skeleton' }), { pointerId: 1 });
    const canvas = screen.getByLabelText('Editor canvas');
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 100, height: 100 } as DOMRect);
    fireEvent.pointerDown(canvas, { pointerId: 2, clientX: 25, clientY: 50 });
    fireEvent.pointerUp(canvas, { pointerId: 2, clientX: 25, clientY: 50 });
    await waitFor(() => expect(container.querySelector('.game-screen')).toHaveClass('is-unsaved'));

    fireEvent.click(screen.getByRole('button', { name: 'Resources' }));
    await waitFor(() => expect(editorApi.postTransaction).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('heading', { name: 'Resources destination' })).toBeNull();
    expect(container.querySelector('.game-screen')).toHaveClass('is-editing', 'is-unsaved');
    expect(host.controller.dispose).not.toHaveBeenCalled();
  });
  it('reopens a live editor from the saved head without replaying the original design', async () => {
    const { container } = renderGame('/g/game?mode=play');
    await readyPlayFrame(undefined, false, [], false, ['live-edit']);
    const mode = within(screen.getByRole('group', { name: 'Mode' }));
    fireEvent.click(mode.getByRole('button', { name: 'Edit' }));
    await waitFor(() => expect(editorApi.openTransactionStream).toHaveBeenCalledWith('game', 'main', 4));
    fireEvent.click(mode.getByRole('button', { name: 'Play' }));
    await waitFor(() => expect(container.querySelector('.game-screen.is-playing')).toBeVisible());

    const doc = { schemaVersion: 1, globals: { speed: 3 }, entities: {} };
    editorApi.getDesignSnapshot.mockResolvedValue({ rev: 5, buildId: 'build', doc });
    host.controller.applyDesign.mockClear();
    fireEvent.click(mode.getByRole('button', { name: 'Edit' }));
    await waitFor(() => expect(editorApi.openTransactionStream).toHaveBeenCalledWith('game', 'main', 5));
    expect(host.controller.applyDesign.mock.calls).toEqual([[5, doc, []]]);
    expect(host.mountGameFrame).toHaveBeenCalledTimes(1);
  });
  it('keeps the editor open when the running game refuses to resume', async () => {
    host.controller.switchLiveMode.mockImplementation(async (mode: string) => {
      if (mode === 'play') throw new Error('refused');
    });
    const { container } = renderGame('/g/game?mode=edit');
    await readyPlayFrame(undefined, false, [], false, ['live-edit']);
    fireEvent.click(within(screen.getByRole('group', { name: 'Mode' })).getByRole('button', { name: 'Play' }));
    await waitFor(() => expect(host.controller.switchLiveMode).toHaveBeenCalledWith('play'));
    expect(container.querySelector('.game-screen.is-editing')).toBeVisible();
    expect(host.controller.dispose).not.toHaveBeenCalled();
  });
  it('waits for an instance count addition to validate and save before Play', async () => {
    const id = 'e_01BX5ZZKBKACTAV9WEVGEMMVRZ';
    editorApi.getDesignSnapshot.mockResolvedValue({
      rev: 4,
      buildId: 'build',
      doc: {
        schemaVersion: 1,
        globals: { 'scenery.backdrop': { assetId: 'backdrop' } },
        entities: { [id]: { id, prefab: 'scenery:goblin', level: 'main', origin: 'build', props: {} } },
      },
    });
    let validate!: () => void;
    host.controller.validatePlacement.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          validate = () => resolve({ ok: true });
        }),
    );
    renderGame('/g/game?mode=edit');
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
    act(() =>
      host.mountGameFrame.mock.calls.at(-1)?.[0]?.onState?.({
        bridgeState: 'ready',
        dropped: 0,
        manifest: {
          id: 'cellar',
          title: 'Goblin Cellar',
          inputs: { actions: {} },
          presentation: { orientation: 'any', minLogical: { w: 320, h: 180 }, fit: 'responsive' },
          view: 'main',
          dimension: '2d',
          capabilities: ['live-edit'],
          palette: { categories: [], items: [] },
          tools: ['select'],
          gizmos: {},
          controls: [
            {
              id: 'goblin.count',
              label: 'Count',
              scope: 'prefab',
              path: '/props/goblin.count',
              default: 1,
              widget: { kind: 'count', min: 1, max: 3, semantics: 'instances' },
            },
          ],
        },
      }),
    );
    const select = within(await screen.findByRole('toolbar', { name: 'Tools' })).getByRole('button', {
      name: 'Select',
    });
    await waitFor(() => expect(select).toBeEnabled());
    fireEvent.click(select);
    fireEvent.click(await screen.findByRole('button', { name: 'goblin' }));
    fireEvent.click(screen.getByRole('button', { name: 'Increase Count' }));
    expect(host.controller.validatePlacement).toHaveBeenCalledWith('scenery:goblin', expect.anything(), 3_000);

    const mode = within(screen.getByRole('group', { name: 'Mode' }));
    await act(async () => fireEvent.click(mode.getByRole('button', { name: 'Play' })));
    expect(host.controller.switchLiveMode).not.toHaveBeenCalledWith('play');

    await act(async () => validate());
    await waitFor(() => expect(host.controller.switchLiveMode).toHaveBeenCalledWith('play'));
    expect(editorApi.postTransaction).toHaveBeenCalledOnce();
    expect(editorApi.postTransaction.mock.invocationCallOrder[0]).toBeLessThan(
      host.controller.switchLiveMode.mock.invocationCallOrder.at(-1)!,
    );
  });
  it('suspends portaled editor actions while Play awaits acknowledgement', async () => {
    let acknowledgePlay!: () => void;
    host.controller.switchLiveMode.mockImplementation(async (mode: string) => {
      if (mode === 'edit') return;
      return new Promise<void>((resolve) => {
        acknowledgePlay = resolve;
      });
    });
    renderGame('/g/game?mode=edit');
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
    act(() =>
      host.mountGameFrame.mock.calls.at(-1)?.[0]?.onState?.({
        bridgeState: 'ready',
        dropped: 0,
        manifest: {
          id: 'cellar',
          title: 'Goblin Cellar',
          inputs: { actions: {} },
          presentation: { orientation: 'any', minLogical: { w: 320, h: 180 }, fit: 'responsive' },
          view: 'main',
          dimension: '2d',
          capabilities: ['live-edit'],
          palette: { categories: [], items: [] },
          tools: ['select'],
          gizmos: {},
          editorPanels: [{ id: 'arena', controls: [], actions: [{ id: 'enemy.clear', label: 'Clear all' }] }],
        },
      }),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Arena' }));
    expect(screen.getByRole('button', { name: 'Clear all' })).toBeVisible();

    const mode = within(screen.getByRole('group', { name: 'Mode' }));
    fireEvent.click(mode.getByRole('button', { name: 'Play' }));
    await waitFor(() => expect(host.controller.switchLiveMode).toHaveBeenCalledWith('play'));
    expect(screen.queryByRole('button', { name: 'Clear all' })).toBeNull();

    await act(async () => acknowledgePlay());
    expect(mode.getByRole('button', { name: 'Play' })).toHaveAttribute('aria-pressed', 'true');
  });
  it.each([true, false])('waits for the game when browser history requests Play (accepted: %s)', async (accepted) => {
    let replyToPlay!: () => void;
    host.controller.switchLiveMode.mockImplementation(async (mode: string) => {
      if (mode === 'edit') return;
      return new Promise<void>((resolve, reject) => {
        replyToPlay = () => (accepted ? resolve() : reject(new Error('refused')));
      });
    });
    const { container, router } = renderGameHistory(['/g/game?mode=play', '/g/game?mode=edit']);
    await readyPlayFrame(undefined, false, [], false, ['live-edit']);
    await waitFor(() => expect(editorApi.openTransactionStream).toHaveBeenCalledWith('game', 'main', 4));
    host.controller.setMode.mockClear();
    editorApi.releaseLease.mockClear();

    await act(async () => router.navigate(-1));

    await waitFor(() => expect(host.controller.switchLiveMode).toHaveBeenCalledWith('play'));
    expect(container.querySelector('.game-screen.is-editing')).toBeVisible();
    expect(host.controller.setMode).not.toHaveBeenCalledWith('play');
    expect(editorApi.releaseLease).not.toHaveBeenCalled();

    await act(async () => replyToPlay());

    await waitFor(() => expect(router.state.location.search).toBe(accepted ? '?mode=play' : '?mode=edit'));
    expect(container.querySelector(accepted ? '.game-screen.is-playing' : '.game-screen.is-editing')).toBeVisible();
    expect(host.controller.switchLiveMode.mock.calls.filter(([mode]) => mode === 'play')).toHaveLength(1);
    if (!accepted) expect(editorApi.releaseLease).not.toHaveBeenCalled();
    expect(host.mountGameFrame).toHaveBeenCalledTimes(1);
    expect(host.controller.dispose).not.toHaveBeenCalled();
  });
  it.each(['history', 'the Mode control'])(
    'honours Forward to Edit while Play requested by %s awaits acknowledgement',
    async (source) => {
      let acknowledgePlay!: () => void;
      host.controller.switchLiveMode.mockImplementation(async (mode: string) => {
        if (mode === 'edit') return;
        return new Promise<void>((resolve) => {
          acknowledgePlay = resolve;
        });
      });
      const { container, router } = renderGameHistory(['/g/game?mode=play', '/g/game?mode=edit']);
      await readyPlayFrame(undefined, false, [], false, ['live-edit']);
      await waitFor(() => expect(editorApi.openTransactionStream).toHaveBeenCalledWith('game', 'main', 4));

      if (source === 'the Mode control') {
        fireEvent.click(within(screen.getByRole('group', { name: 'Mode' })).getByRole('button', { name: 'Play' }));
        await waitFor(() => expect(host.controller.switchLiveMode).toHaveBeenCalledWith('play'));
      }
      await act(async () => router.navigate(-1));
      await waitFor(() => expect(host.controller.switchLiveMode).toHaveBeenCalledWith('play'));
      await act(async () => router.navigate(1));
      await act(async () => acknowledgePlay());

      expect(router.state.location.search).toBe('?mode=edit');
      await waitFor(() =>
        expect(host.controller.switchLiveMode.mock.calls.map(([mode]) => mode)).toEqual(['edit', 'play', 'edit']),
      );
      expect(container.querySelector('.game-screen.is-editing')).toBeVisible();
      expect(host.mountGameFrame).toHaveBeenCalledTimes(1);
      expect(host.controller.dispose).not.toHaveBeenCalled();
    },
  );

  it.each(['/g/game', '/g/game/versions'])(
    'honours Back to %s while an Edit acknowledgement is pending',
    async (path) => {
      let acknowledgeEdit!: () => void;
      host.controller.switchLiveMode.mockImplementation((mode: string) =>
        mode === 'edit' ? new Promise<void>((resolve) => (acknowledgeEdit = resolve)) : Promise.resolve(),
      );
      const { container, router } = renderGameHistory([`${path}?mode=play`, '/g/game?mode=play']);
      await readyPlayFrame(undefined, false, [], false, ['live-edit']);

      fireEvent.click(within(screen.getByRole('group', { name: 'Mode' })).getByRole('button', { name: 'Edit' }));
      await waitFor(() => expect(host.controller.switchLiveMode).toHaveBeenCalledWith('edit'));
      await act(async () => router.navigate(-1));
      const playEntry = router.state.location.key;
      await act(async () => acknowledgeEdit());

      expect(router.state.location).toMatchObject({ key: playEntry, pathname: path, search: '?mode=play' });
      await waitFor(() => expect(host.controller.switchLiveMode).toHaveBeenCalledWith('play'));
      expect(container.querySelector('.game-screen')).toHaveClass('is-playing');
      expect(host.mountGameFrame).toHaveBeenCalledTimes(1);
      expect(host.controller.dispose).not.toHaveBeenCalled();
    },
  );

  it.each(['up', 'cancel'])('accepts a later touch after another finger ends during validation (%s)', async (end) => {
    let validate!: (result: { ok: true }) => void;
    host.controller.validatePlacement.mockImplementationOnce(() => new Promise((resolve) => (validate = resolve)));
    renderGame('/g/game?mode=edit');
    await readyPlayFrame(undefined, false, ['place'], false, [], {
      categories: [{ id: 'actors', label: 'Actors', kind: 'items' }],
      items: [{ prefab: 'skeleton', label: 'Skeleton', category: 'actors' }],
    });
    const place = within(screen.getByRole('toolbar', { name: 'Tools' })).getByRole('button', { name: 'Place' });
    await waitFor(() => expect(place).toBeEnabled());
    fireEvent.click(place);
    fireEvent.pointerDown(await screen.findByRole('button', { name: 'Skeleton' }), { pointerId: 1 });
    const canvas = screen.getByLabelText('Editor canvas');
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 100, height: 100 } as DOMRect);
    fireEvent.pointerDown(canvas, { pointerId: 2, pointerType: 'touch', clientX: 25, clientY: 50 });
    fireEvent.pointerDown(canvas, { pointerId: 3, pointerType: 'touch', clientX: 40, clientY: 50 });
    fireEvent.pointerUp(canvas, { pointerId: 2, pointerType: 'touch', clientX: 25, clientY: 50 });
    if (end === 'cancel') fireEvent.pointerCancel(canvas, { pointerId: 3, pointerType: 'touch' });
    else fireEvent.pointerUp(canvas, { pointerId: 3, pointerType: 'touch', clientX: 40, clientY: 50 });
    await act(async () => validate({ ok: true }));
    await waitFor(() => expect(editorApi.postTransaction).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.getByText('Saved')).toBeInTheDocument());

    fireEvent.pointerDown(canvas, { pointerId: 4, pointerType: 'touch', clientX: 70, clientY: 50 });
    fireEvent.pointerUp(canvas, { pointerId: 4, pointerType: 'touch', clientX: 70, clientY: 50 });
    await waitFor(() => expect(editorApi.postTransaction).toHaveBeenCalledTimes(2));
  });

  it('ignores a rejected touch after validation finishes and another touch begins', async () => {
    let validate!: (result: { ok: true }) => void;
    host.controller.validatePlacement.mockImplementationOnce(() => new Promise((resolve) => (validate = resolve)));
    renderGame('/g/game?mode=edit');
    await readyPlayFrame(undefined, false, ['place'], false, [], {
      categories: [{ id: 'actors', label: 'Actors', kind: 'items' }],
      items: [{ prefab: 'skeleton', label: 'Skeleton', category: 'actors' }],
    });
    const place = within(screen.getByRole('toolbar', { name: 'Tools' })).getByRole('button', { name: 'Place' });
    await waitFor(() => expect(place).toBeEnabled());
    fireEvent.click(place);
    fireEvent.pointerDown(await screen.findByRole('button', { name: 'Skeleton' }), { pointerId: 1 });
    const canvas = screen.getByLabelText('Editor canvas');
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 100, height: 100 } as DOMRect);
    fireEvent.pointerDown(canvas, { pointerId: 2, pointerType: 'touch', clientX: 25, clientY: 50 });
    fireEvent.pointerUp(canvas, { pointerId: 2, pointerType: 'touch', clientX: 25, clientY: 50 });
    fireEvent.pointerDown(canvas, { pointerId: 3, pointerType: 'touch', clientX: 80, clientY: 50 });
    await act(async () => validate({ ok: true }));
    await waitFor(() => expect(editorApi.postTransaction).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.getByText('Saved')).toBeInTheDocument());

    fireEvent.pointerDown(canvas, { pointerId: 4, pointerType: 'touch', clientX: 25, clientY: 50 });
    fireEvent.pointerMove(canvas, { pointerId: 3, pointerType: 'touch', clientX: 90, clientY: 50 });
    fireEvent.pointerUp(canvas, { pointerId: 3, pointerType: 'touch', clientX: 90, clientY: 50 });
    fireEvent.pointerUp(canvas, { pointerId: 4, pointerType: 'touch', clientX: 25, clientY: 50 });
    await waitFor(() => expect(editorApi.postTransaction).toHaveBeenCalledTimes(2));
    expect(editorApi.postTransaction.mock.calls[1]?.[2].commands).toEqual([
      expect.objectContaining({
        args: expect.objectContaining({ prefab: 'skeleton', props: { pose: { position: [80, 90, 0] } } }),
      }),
    ]);
  });
  it('handles a refused Play after history interrupts the first Edit acknowledgement', async () => {
    let acknowledgeEdit!: () => void;
    host.controller.switchLiveMode.mockImplementation((mode: string) => {
      if (mode === 'play') return Promise.reject(new Error('refused'));
      return new Promise<void>((resolve) => {
        acknowledgeEdit = resolve;
      });
    });
    const { container, router } = renderGameHistory(['/g/game?mode=play', '/g/game?mode=edit']);
    await readyPlayFrame(undefined, false, [], false, ['live-edit']);
    await waitFor(() => expect(host.controller.switchLiveMode).toHaveBeenCalledWith('edit'));
    host.controller.setMode.mockClear();

    await act(async () => router.navigate(-1));
    await act(async () => acknowledgeEdit());

    await waitFor(() => expect(host.controller.switchLiveMode).toHaveBeenCalledWith('play'));
    expect(host.controller.setMode).not.toHaveBeenCalledWith('play');
    expect(router.state.location.search).toBe('?mode=edit');
    expect(container.querySelector('.game-screen.is-editing')).toBeVisible();
    expect(host.mountGameFrame).toHaveBeenCalledTimes(1);
  });
  it.each(['/g/game?mode=play', '/g/game?mode=play&net=1', '/g/game/versions?mode=play&net=1'])(
    'honours Back to %s while Edit requested by the Mode control awaits acknowledgement',
    async (destination) => {
      let acknowledgeEdit!: () => void;
      host.controller.switchLiveMode.mockImplementation(async (mode: string) => {
        if (mode === 'play') return;
        return new Promise<void>((resolve) => {
          acknowledgeEdit = resolve;
        });
      });
      const { container, router } = renderGameHistory([destination, '/g/game?mode=play&net=1']);
      await readyPlayFrame(undefined, false, [], false, ['live-edit']);
      fireEvent.click(within(screen.getByRole('group', { name: 'Mode' })).getByRole('button', { name: 'Edit' }));
      await waitFor(() => expect(host.controller.switchLiveMode).toHaveBeenCalledWith('edit'));

      await act(async () => router.navigate(-1));
      await act(async () => acknowledgeEdit());

      const { pathname, search } = router.state.location;
      expect(`${pathname}${search}`).toBe(destination);
      await waitFor(() =>
        expect(host.controller.switchLiveMode.mock.calls.map(([mode]) => mode)).toEqual(['edit', 'play']),
      );
      expect(container.querySelector('.game-screen.is-playing')).toBeVisible();
      expect(host.mountGameFrame).toHaveBeenCalledTimes(1);
      expect(host.controller.dispose).not.toHaveBeenCalled();
      expect(screen.queryByRole('dialog', { name: 'Paused' })).not.toBeInTheDocument();
    },
  );
  it.each(['browser Back', 'choosing another scene'])(
    'sends the saved scene before leaving it via %s',
    async (action) => {
      const scene: SceneDoc = {
        schemaVersion: 1,
        game: 'game',
        scene: 'room',
        packAdapter: 'test',
        layers: {},
        objects: {},
        hd2d: {},
      };
      let finishSave!: () => void;
      const flush = vi.fn(
        () =>
          new Promise<SceneDoc>((resolve) => {
            finishSave = () => resolve(scene);
          }),
      );
      useRealMap.flush = flush;
      if (action === 'choosing another scene') {
        editorApi.getEditorScenes.mockResolvedValue({ scenes: [{ id: 'cave', rev: 1, author: 'kevin' }] });
      }
      const { container, router } = renderGameHistory(['/g/game?mode=play', '/g/game?mode=edit&scene=room']);
      await readyPlayFrame(undefined, false, [], false, ['live-edit']);
      await screen.findByRole('textbox', { name: 'Map draft' });

      if (action === 'browser Back') await act(async () => router.navigate(-1));
      else {
        fireEvent.click(
          within(await screen.findByRole('toolbar', { name: 'Tools' })).getByRole('button', { name: 'Scenes' }),
        );
        fireEvent.click(screen.getByRole('button', { name: 'Cave, changed by you, revision 1' }));
      }

      await waitFor(() => expect(flush).toHaveBeenCalledOnce());
      expect(screen.getByRole('textbox', { name: 'Map draft' })).toBeInTheDocument();
      expect(host.controller.switchLiveMode).not.toHaveBeenCalledWith('play');

      await act(async () => finishSave());

      expect(host.controller.applyScene).toHaveBeenCalledWith(scene);
      if (action === 'browser Back') {
        expect(host.controller.switchLiveMode).toHaveBeenCalledWith('play');
        expect(container.querySelector('.game-screen.is-playing')).toBeVisible();
      } else {
        expect(new URLSearchParams(router.state.location.search).get('scene')).toBe('cave');
        expect(host.controller.switchLiveMode).not.toHaveBeenCalledWith('play');
      }
      expect(host.mountGameFrame).toHaveBeenCalledTimes(1);
    },
  );
  it('waits for unmounted scenes to save when browser history changes the open map', async () => {
    const room: SceneDoc = {
      schemaVersion: 1,
      game: 'game',
      scene: 'room',
      packAdapter: 'test',
      layers: {},
      objects: {},
      hd2d: {},
    };
    let finishSave!: (saved: SceneDoc) => void;
    const savingRoom = new Promise<SceneDoc>((resolve) => {
      finishSave = resolve;
    });
    const flush = vi.fn((scene: string) => (scene === 'room' ? savingRoom : Promise.resolve(null)));
    useRealMap.flush = flush;
    const { router } = renderGameHistory(['/g/game?mode=edit&scene=cave', '/g/game?mode=edit&scene=room']);
    await readyPlayFrame(undefined, false, [], false, ['live-edit']);
    await screen.findByRole('textbox', { name: 'Map draft' });
    await act(async () => router.navigate(-1));
    expect(new URLSearchParams(router.state.location.search).get('scene')).toBe('cave');

    fireEvent.click(within(screen.getByRole('group', { name: 'Mode' })).getByRole('button', { name: 'Play' }));
    await waitFor(() => expect(flush).toHaveBeenCalledWith('room'));
    expect(host.controller.switchLiveMode).not.toHaveBeenCalledWith('play');

    await act(async () => finishSave(room));
    expect(host.controller.applyScene).toHaveBeenCalledWith(room);
    expect(host.controller.switchLiveMode).toHaveBeenCalledWith('play');
    expect(host.controller.applyScene.mock.invocationCallOrder[0]).toBeLessThan(
      host.controller.switchLiveMode.mock.invocationCallOrder.at(-1)!,
    );
    expect(host.mountGameFrame).toHaveBeenCalledTimes(1);
  });
  it('keeps a replacement run usable while the previous run is still saving', async () => {
    let finishSave!: () => void;
    const flush = vi.fn(
      () =>
        new Promise<null>((resolve) => {
          finishSave = () => resolve(null);
        }),
    );
    useRealMap.flush = flush;
    const { container, router } = renderGameHistory([
      '/g/game?mode=play&scenario=cave',
      '/g/game?mode=edit&scene=room',
    ]);
    await readyPlayFrame(undefined, false, [], false, ['live-edit']);
    await screen.findByRole('textbox', { name: 'Map draft' });
    const gameScreen = container.querySelector('.game-screen');
    const modeControl = () => within(screen.getByRole('group', { name: 'Mode' }));
    fireEvent.click(modeControl().getByRole('button', { name: 'Play' }));
    await waitFor(() => expect(flush).toHaveBeenCalledOnce());
    expect(gameScreen).toHaveAttribute('inert');

    await act(async () => router.navigate(-1));
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalledTimes(2));
    await readyPlayFrame(undefined, false, [], false, ['live-edit']);
    expect(gameScreen).not.toHaveAttribute('inert');

    let finishEdit!: () => void;
    host.controller.switchLiveMode.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishEdit = resolve;
        }),
    );
    fireEvent.click(modeControl().getByRole('button', { name: 'Edit' }));
    expect(gameScreen).toHaveAttribute('inert');
    await act(async () => finishSave());
    expect(gameScreen).toHaveAttribute('inert');

    await act(async () => finishEdit());
    expect(gameScreen).not.toHaveAttribute('inert');
    expect(modeControl().getByRole('button', { name: 'Edit' })).toHaveAttribute('aria-pressed', 'true');
  });
  it('leaves an unchanged linked map untouched across Edit and Play', async () => {
    useRealMap.enabled = true;
    let finish!: () => void;
    host.controller.switchLiveMode.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    editorApi.getEditorScene.mockResolvedValue({
      rev: 1,
      author: null,
      doc: { game: 'game', scene: 'room', layers: {} },
      sprites: {},
    });
    renderGame('/g/game?mode=edit&scene=room');
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled(), { timeout: 10_000 });
    expect(editorApi.getEditorScene).not.toHaveBeenCalled();
    await readyPlayFrame(undefined, false, [], false, ['live-edit']);
    await waitFor(() => expect(host.controller.switchLiveMode).toHaveBeenCalledWith('edit'));
    expect(editorApi.getEditorScene).not.toHaveBeenCalled();
    expect(host.controller.applyScene).not.toHaveBeenCalled();
    await act(async () => finish());
    await waitFor(() => expect(editorApi.getEditorScene).toHaveBeenCalledWith('game', 'room'));
    fireEvent.click(within(screen.getByRole('group', { name: 'Mode' })).getByRole('button', { name: 'Play' }));
    await waitFor(() => expect(host.controller.switchLiveMode).toHaveBeenCalledWith('play'));
    expect(host.controller.applyScene).not.toHaveBeenCalled();
  });
  it('returns a direct edit link to play if the game refuses the initial hold', async () => {
    host.controller.switchLiveMode.mockRejectedValue(new Error('refused'));
    const { container } = renderGame('/g/game?mode=edit');
    await readyPlayFrame(undefined, false, [], false, ['live-edit']);
    await waitFor(() => expect(container.querySelector('.game-screen.is-playing')).toBeVisible());
    expect(host.controller.dispose).not.toHaveBeenCalled();
  });
  it('returns to play from a scenario that has no scene document', async () => {
    useRealMap.enabled = true;
    editorApi.getEditorScene.mockRejectedValueOnce(new Error('scene not found'));
    const { container } = renderGame('/g/game?mode=edit&scene=scenario');
    await readyPlayFrame(undefined, false, [], false, ['live-edit']);
    await waitFor(() => expect(editorApi.getEditorScene).toHaveBeenCalledWith('game', 'scenario'));
    fireEvent.click(within(screen.getByRole('group', { name: 'Mode' })).getByRole('button', { name: 'Play' }));
    await waitFor(() => expect(container.querySelector('.game-screen.is-playing')).toBeVisible());
    expect(host.mountGameFrame).toHaveBeenCalledTimes(1);
  });
  it('offers the direct edit toggle when a live-edit game starts in play', async () => {
    const { container } = renderGame('/g/game?mode=play');
    await readyPlayFrame(undefined, false, [], false, ['live-edit']);
    fireEvent.click(within(screen.getByRole('group', { name: 'Mode' })).getByRole('button', { name: 'Edit' }));
    await waitFor(() => expect(container.querySelector('.game-screen.is-editing')).toBeVisible());
    expect(host.mountGameFrame).toHaveBeenCalledTimes(1);
    expect(host.controller.pause).not.toHaveBeenCalled();
  });
  it('forwards scenario and seed to the game while retaining edit mode', async () => {
    const { container } = renderGame('/g/game?scenario=combat-chain&seed=7&mode=edit&room=room-1');
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
    expect(host.mountGameFrame.mock.calls.at(-1)?.[0]?.params).toEqual({ scenario: 'combat-chain', seed: '7' });
    expect(container.querySelector('.game-screen.is-playing')).not.toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: 'Mode' })).getByRole('button', { name: 'Play' })).toBeVisible();
    cleanup();
    host.mountGameFrame.mockClear();
    renderGame('/g/game?mode=edit');
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
    expect(host.mountGameFrame.mock.calls.at(-1)?.[0]?.params).toMatchObject({ seed: expect.any(String) });
    expect(host.mountGameFrame.mock.calls.at(-1)?.[0]?.replay).toMatchObject({ seed: expect.any(Number) });
  });
  it("plays a linked build with that build's own design, not the branch head, and keeps its scenario", async () => {
    const reviewed = { rev: 0, buildId: 'build_reviewed', doc: { schemaVersion: 1, globals: { g: 1 }, entities: {} } };
    editorApi.getBuildDesign.mockResolvedValue(reviewed);
    renderGame('/g/game?mode=edit&build=build_reviewed&scenario=combat-chain');
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
    expect(editorApi.getBuildDesign).toHaveBeenCalledWith('game', 'build_reviewed');
    expect(host.mountGameFrame).toHaveBeenCalledTimes(1);
    expect(host.mountGameFrame.mock.calls[0]?.[0]).toMatchObject({
      buildId: 'build_reviewed',
      design: reviewed,
      params: { scenario: 'combat-chain' },
    });
  });
  it('keeps a linked build read-only: no branch lease, and the head design never replaces it', async () => {
    const reviewed = { rev: 0, buildId: 'build_reviewed', doc: { schemaVersion: 1, globals: { g: 1 }, entities: {} } };
    editorApi.getBuildDesign.mockResolvedValue(reviewed);
    renderGame('/g/game?mode=edit&build=build_reviewed');
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(editorApi.acquireLease).not.toHaveBeenCalled();
    for (const [, doc] of host.controller.applyDesign.mock.calls) expect(doc).toEqual(reviewed.doc);
    expect(host.mountGameFrame).toHaveBeenCalledTimes(1);
  });
  it('plays the branch head without another request when the link names the head build', async () => {
    renderGame('/g/game?mode=edit&build=build');
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
    expect(editorApi.getBuildDesign).not.toHaveBeenCalled();
    expect(host.mountGameFrame.mock.calls.at(-1)?.[0]).toMatchObject({ buildId: 'build' });
  });
  it('shows the frame error when a linked build cannot be read', async () => {
    editorApi.getBuildDesign.mockRejectedValue(new Error('build_not_found'));
    renderGame('/g/game?mode=edit&build=build_gone');
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }, { timeout: 10_000 }));
    await waitFor(() => expect(editorApi.getBuildDesign).toHaveBeenCalledTimes(2));
    /* Never the branch head in its place: the creator asked for that build. */
    expect(host.mountGameFrame).not.toHaveBeenCalled();
  });
  it("keeps an older build's own menu button look out of the shared play menu", async () => {
    renderGame();
    await readyPlayFrame({ colour: '#e02020', icon: 'pause' });
    await waitFor(() => expect(screen.getByTestId('menu-controls')).toHaveTextContent('hideButton'));
    expect(screen.getByTestId('menu-controls').textContent?.split(',')).not.toContain('button');
  });
  // Restart has to start a fresh game, not just close the menu: the frame is mounted again from scratch.
  it('restarts solo play from the pause panel with a new game frame', async () => {
    renderGame();
    await readyPlayFrame();
    const mounts = host.mountGameFrame.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));

    fireEvent.click(within(screen.getByRole('dialog', { name: 'Paused' })).getByRole('button', { name: 'Restart' }));

    await waitFor(() => expect(host.mountGameFrame.mock.calls.length).toBe(mounts + 1));
    expect(screen.queryByRole('dialog', { name: 'Paused' })).not.toBeInTheDocument();
  });
  it('defaults to a full-screen play view with the host actions only inside the menu', async () => {
    const { container } = renderGame();

    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
    expect(container.querySelector('.game-screen.is-playing')).toBeVisible();
    expect(container.querySelector('.play-bar')).not.toBeInTheDocument();
    expect(screen.getByText('Goblin Cellar').closest('.game-loading-cover')).toBeInTheDocument();
    expect(screen.queryByText('Draft')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Leave game' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));

    expect(screen.getByRole('button', { name: 'Leave game' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Ask for a change' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Invite' })).toBeVisible();
    await waitFor(() =>
      expect(host.mountGameFrame).toHaveBeenCalledWith(
        expect.objectContaining({
          gameId: 'game',
          buildId: 'build',
          mode: 'play',
          replay: { seed: expect.any(Number) },
          gamesOrigin: 'http://127.0.0.1:10000',
        }),
      ),
    );
    const mount = host.mountGameFrame.mock.calls.at(-1)?.[0];
    expect(mount?.params?.seed).toBe(String(mount?.replay?.seed));
  }, 10_000);

  it('shares mode in the query and acquires an edit lease', async () => {
    const { container } = renderGame();
    await readyPlayFrame(undefined, false, [], false);
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));

    fireEvent.click(within(screen.getByRole('group', { name: 'Menu' })).getByRole('button', { name: 'Edit' }));

    await waitFor(() => expect(editorApi.acquireLease).toHaveBeenCalledWith('game', 'main', expect.any(String)));
    expect(host.controller.setMode).toHaveBeenCalledWith('play');
    expect(container.querySelector('.game-screen.is-editing')).toBeVisible();
    expect(container.querySelector('.play-bar')).not.toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: 'Mode' })).getByRole('button', { name: 'Play' })).toBeVisible();
  });

  it('asks for a change in the build chat for this game and branch', async () => {
    renderGame();
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));

    fireEvent.click(screen.getByRole('button', { name: 'Ask for a change' }));

    expect(useDock.getState()).toMatchObject({
      view: 'chat',
      draft: { gameId: 'game', branchId: 'main', title: 'Goblin Cellar' },
    });
  });

  it('asks for the change on main when the editor opened the main branch by its id', async () => {
    // Admission only accepts the literal 'main'; the games screen opens branches by id.
    branchList.value = [
      { id: 'b_main', name: 'main' },
      { id: 'b_side', name: 'side' },
    ];
    renderGame('/g/game?v=b_main');
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));

    fireEvent.click(screen.getByRole('button', { name: 'Ask for a change' }));

    expect(useDock.getState().draft).toMatchObject({ gameId: 'game', branchId: 'main' });
  });

  it('detects a finished main build when the editor opened main by id', async () => {
    branchList.value = [{ id: 'b_main', name: 'main' }];
    editorApi.getDesignSnapshot
      .mockResolvedValueOnce({
        rev: 0,
        buildId: editorApi.NO_BUILD_ID,
        doc: { schemaVersion: 1, globals: {}, entities: {} },
      })
      .mockResolvedValue({ rev: 0, buildId: 'new-build', doc: { schemaVersion: 1, globals: {}, entities: {} } });
    editorApi.listJobs.mockResolvedValue({
      jobs: [{ id: 'job', branchId: 'main', state: 'done', updatedAt: '2026-11-13T00:00:00Z' }],
    });
    editorApi.getOptionalReapply.mockResolvedValue({ available: false });
    renderGame('/g/game?v=b_main');
    await waitFor(() =>
      expect(host.mountGameFrame).toHaveBeenCalledWith(expect.objectContaining({ buildId: 'new-build' })),
    );
  });

  it('reports a denied edit lease as read only', async () => {
    editorApi.acquireLease.mockResolvedValue({ ok: false, kind: 'lease-lost', holder: 'other-session' });

    renderGame('/g/game?mode=edit');
    await readyPlayFrame(undefined, false, [], false);

    expect(await screen.findByText('Read only')).toBeVisible();
  });

  it('marks and mounts the current release as published', async () => {
    editorApi.getOptionalPublished.mockResolvedValue({
      available: true,
      modified: true,
      etag: '"release"',
      value: { buildId: 'build' },
    });

    renderGame('/g/game?mode=edit');

    await waitFor(() =>
      expect(host.mountGameFrame).toHaveBeenLastCalledWith(expect.objectContaining({ build: 'published' })),
    );
  });

  it('disposes the frame before returning to Games', async () => {
    renderGame();
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Leave game' }));

    expect(await screen.findByRole('heading', { name: 'Games destination' })).toBeVisible();
    expect(host.controller.dispose).toHaveBeenCalled();
  });

  it('keeps the first editor destination while the room is leaving', async () => {
    let finishLeave!: () => void;
    const pendingLeave = new Promise<void>((resolve) => {
      finishLeave = resolve;
    });
    const leave = vi.fn(() => pendingLeave);
    roomOverride.enabled = true;
    roomOverride.phase = 'editing';
    Object.assign(roomOverride.session, { leave });
    renderGame('/g/game?mode=edit&room=room-1');

    fireEvent.click(await screen.findByRole('button', { name: 'Resources' }));
    const editor = screen.getByRole('region', { name: 'Play and edit' });
    expect(editor.querySelector('[data-game-underlay]')).toHaveAttribute('inert');
    expect(within(screen.getByRole('group', { name: 'Mode' })).getByRole('button', { name: 'Play' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Back to games' }));
    await act(async () => finishLeave());

    expect(leave).toHaveBeenCalledOnce();
    expect(await screen.findByRole('heading', { name: 'Resources destination' })).toBeVisible();
  });

  it('keeps browser Back navigation when an older editor room exit completes', async () => {
    let finishLeave!: () => void;
    const leave = vi.fn(() => new Promise<void>((resolve) => (finishLeave = resolve)));
    roomOverride.enabled = true;
    roomOverride.phase = 'editing';
    Object.assign(roomOverride.session, { leave });
    const router = createMemoryRouter(
      [
        {
          path: '/g/:gameId',
          element: (
            <GameMenuProvider>
              <GameMenuProbe />
              <GameScreen />
            </GameMenuProvider>
          ),
        },
        { path: '/settings/energy', element: <h1>Resources destination</h1> },
      ],
      { initialEntries: ['/g/other?mode=edit', '/g/game?mode=edit&room=room-1'] },
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Resources' }));
    expect(leave).toHaveBeenCalledOnce();
    await act(async () => router.navigate(-1));
    await waitFor(() => expect(document.querySelector('[data-game-underlay]')).toBeInTheDocument());
    await act(async () => finishLeave());

    expect(router.state.location.pathname).toBe('/g/other');
    expect(document.querySelector('[data-game-underlay]')).not.toHaveAttribute('inert');
  });

  it('reloads the game at its title when Back has no handler, leaving the online room first', async () => {
    const leave = vi.fn().mockResolvedValue(undefined);
    roomOverride.enabled = true;
    Object.assign(roomOverride.session, { leave });
    renderGame('/g/game?room=room-1');
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
    const mounts = host.mountGameFrame.mock.calls.length;

    await act(async () => host.mountGameFrame.mock.calls.at(-1)![0]!.onRootRequest!());

    expect(leave).toHaveBeenCalledOnce();
    await waitFor(() => expect(host.mountGameFrame.mock.calls.length).toBeGreaterThan(mounts));
    /* Only a solo game records a replay: the reloaded frame no longer believes it is in the room. */
    await waitFor(() => expect(host.mountGameFrame.mock.calls.at(-1)![0]).toHaveProperty('replay'));
    expect(screen.queryByRole('heading', { name: 'Games destination' })).toBeNull();
  });

  it('reloads a solo game at its title when Back has no handler', async () => {
    renderGame();
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
    const mounts = host.mountGameFrame.mock.calls.length;

    await act(async () => host.mountGameFrame.mock.calls.at(-1)![0]!.onRootRequest!());

    await waitFor(() => expect(host.mountGameFrame.mock.calls.length).toBeGreaterThan(mounts));
  });

  it('still returns to the title when the online room cannot be closed cleanly', async () => {
    roomOverride.enabled = true;
    Object.assign(roomOverride.session, { leave: vi.fn().mockRejectedValue(new Error('offline')) });
    renderGame('/g/game?room=room-1');
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());

    await act(async () => host.mountGameFrame.mock.calls.at(-1)![0]!.onRootRequest!());

    await waitFor(() => expect(host.mountGameFrame.mock.calls.at(-1)![0]).toHaveProperty('replay'));
  });

  it('keeps the loading layer if game metadata fails while the build starts', async () => {
    mockPublishedBuild();
    editorApi.getGame.mockRejectedValue(new Error('offline'));
    renderGame();
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
    expect(screen.getByRole('progressbar', { name: 'Loading' })).toBeInTheDocument();
  });

  it('keeps the current game visible when a background design refresh fails', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderGame('/g/game', client);
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
    editorApi.getDesignSnapshot.mockRejectedValueOnce(new Error('offline'));
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['design', 'game'] });
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(client.getQueryState(['design', 'game', 'main', 'owner', undefined, true, false])?.status).toBe('error');
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    expect(host.controller.dispose).not.toHaveBeenCalled();
  });

  it('offers retry when the design request fails', async () => {
    editorApi.getDesignSnapshot.mockRejectedValueOnce(new Error('offline'));
    renderGame();
    const retry = await screen.findByRole('button', { name: 'Try again' });
    expect(screen.queryByRole('progressbar', { name: 'Loading' })).not.toBeInTheDocument();
    fireEvent.click(retry);
    await waitFor(() => expect(editorApi.getDesignSnapshot).toHaveBeenCalledTimes(2));
  });

  it('shows loading while game metadata is pending', async () => {
    editorApi.getGame.mockImplementation(() => new Promise(() => undefined));
    renderGame();
    await waitFor(() => expect(screen.getByRole('progressbar', { name: 'Loading' })).toBeInTheDocument());
    expect(host.mountGameFrame).not.toHaveBeenCalled();
  });

  // Kevin: the loading screen must show the game's own art and logo, never a grey placeholder.
  it("shows the games list's art and logo while game metadata is pending", async () => {
    editorApi.getGame.mockImplementation(() => new Promise(() => undefined));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(
      ['games', 'owner', 'creator'],
      [{ id: 'game', title: 'Goblin Cellar', coverUrl: '/cover.png', logoUrl: '/logo.png' }],
    );
    const { container } = renderGame('/g/game', client);
    await waitFor(() => expect(screen.getByRole('progressbar', { name: 'Loading' })).toBeInTheDocument());
    expect(container.querySelector('.game-loading-cover img')).toHaveAttribute('src', '/cover.png');
    expect(container.querySelector('.game-loading-logo')).toHaveAttribute('src', '/logo.png');
    expect(container.querySelector('.game-cover-placeholder')).toBeNull();
  });

  it('shows the loading layer while the build is being discovered', async () => {
    editorApi.getDesignSnapshot.mockImplementation(() => new Promise(() => undefined));

    renderGame();
    await waitFor(() => expect(editorApi.getGame).toHaveBeenCalled());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 180));
    });

    expect(screen.getByRole('progressbar', { name: 'Loading' })).toBeInTheDocument();
    expect(host.mountGameFrame).not.toHaveBeenCalled();
  });

  it('posts the terminal load measurement through OGM-014 analytics', async () => {
    renderGame();
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
    const options = host.mountGameFrame.mock.calls.at(-1)?.[0];

    act(() => {
      options?.onLoadDone?.({ ms: 420, fetchedBytes: 1024, cachedBytes: 2048 });
    });

    await waitFor(() =>
      expect(editorApi.postAnalyticsEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          gameId: 'game',
          meta: expect.objectContaining({ system: 'game-load', command: 'partial', result: 'ok' }),
        }),
      ),
    );
  });

  it.each(['ready-timeout', 'first-frame-stalled'])(
    'reloads a frame after %s once before showing Try again',
    async (code) => {
      // On a busy host the entry module can outlast the ready timeout once; Kevin saw Try again before the title.
      renderGame();
      await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalledTimes(1));
      const timeout = {
        bridgeState: 'error' as const,
        dropped: 0,
        error: 'game did not become ready in time',
        errorCode: code,
      };
      act(() => host.mountGameFrame.mock.calls.at(-1)?.[0]?.onState?.(timeout));
      await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalledTimes(2));
      expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();

      act(() => host.mountGameFrame.mock.calls.at(-1)?.[0]?.onState?.(timeout));
      expect(await screen.findByRole('button', { name: 'Try again' })).toBeVisible();
      expect(host.mountGameFrame).toHaveBeenCalledTimes(2);
    },
  );

  it('explains unsupported runtimes without automatically reloading', async () => {
    renderGame();
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalledTimes(1));
    act(() =>
      host.mountGameFrame.mock.calls.at(-1)?.[0]?.onState?.({
        bridgeState: 'error',
        dropped: 0,
        errorCode: 'runtime-unsupported',
        error: 'threads',
      }),
    );
    expect(await screen.findByText(/isn.t available to play here yet/i)).toBeVisible();
    expect(host.mountGameFrame).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('retries a stalled load once, then shows Try again', async () => {
    renderGame();
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalledTimes(1));
    const options = host.mountGameFrame.mock.calls.at(-1)?.[0];

    act(() => {
      options?.onLoadStalled?.({ ms: 20_000, fetchedBytes: 1024, cachedBytes: 1024 });
      options?.onState?.({
        bridgeState: 'error',
        dropped: 0,
        error: 'load-stalled',
        errorCode: 'load-stalled',
        load: { phase: 'ready', loaded: 20, total: 100, done: false },
      });
    });

    await waitFor(() =>
      expect(editorApi.postAnalyticsEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          gameId: 'game',
          meta: expect.objectContaining({ system: 'game-load', command: 'partial', result: 'fail' }),
        }),
      ),
    );

    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalledTimes(2));
    act(() =>
      host.mountGameFrame.mock.calls.at(-1)?.[0]?.onState?.({
        bridgeState: 'error',
        dropped: 0,
        error: 'load-stalled',
        errorCode: 'load-stalled',
        load: { phase: 'ready', loaded: 20, total: 100, done: false },
      }),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalledTimes(3));
  });

  it('sends menu resume when the normal pause menu resumes a solo game', async () => {
    const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    renderGame();
    await readyPlayFrame();

    expect(screen.queryByRole('button', { name: 'Pause' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));

    await waitFor(() => expect(host.controller.pause).toHaveBeenCalledOnce());
    expect(screen.getByRole('dialog', { name: 'Paused' })).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
    await waitFor(() => expect(host.controller.resume).toHaveBeenCalledOnce());
    expect(host.controller.menuResume).toHaveBeenCalledOnce();
    expect(screen.queryByRole('group', { name: 'Menu' })).not.toBeInTheDocument();
    focus.mockRestore();
  });

  it('sends menu resume after restoring a game held by an away snapshot', async () => {
    sessionStorage.setItem(
      'ogm.away.game',
      JSON.stringify({ buildId: 'build', save: { saveSchemaVersion: 1, data: { restored: true } } }),
    );
    renderGame();
    await readyPlayFrame();
    expect(await screen.findByRole('dialog', { name: 'Paused' })).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Resume' }));

    await waitFor(() => expect(host.controller.menuResume).toHaveBeenCalledOnce());
    sessionStorage.removeItem('ogm.away.game');
  });

  it('pauses play behind the global menu and resumes on close', async () => {
    renderGame();
    await readyPlayFrame();
    host.controller.pause.mockClear();
    host.controller.resume.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Global menu' }));
    await waitFor(() => expect(host.controller.pause).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole('button', { name: 'Global menu' }));
    await waitFor(() => expect(host.controller.resume).toHaveBeenCalledOnce());
  });

  it('does not resume an away game when the global menu closes', async () => {
    renderGame();
    await readyPlayFrame();
    fireEvent.click(screen.getByRole('button', { name: 'Global menu' }));
    await waitFor(() => expect(host.controller.pause).toHaveBeenCalled());
    host.controller.resume.mockClear();
    act(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    fireEvent.click(screen.getByRole('button', { name: 'Global menu' }));
    expect(host.controller.resume).not.toHaveBeenCalled();
    Reflect.deleteProperty(document, 'visibilityState');
  });

  it('sends menu resume when an away-held game resumes after returning', async () => {
    renderGame();
    await readyPlayFrame();
    act(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(await screen.findByRole('dialog', { name: 'Paused' })).toBeVisible();
    act(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
      document.dispatchEvent(new Event('visibilitychange'));
    });

    fireEvent.click(screen.getByRole('button', { name: 'Resume' }));

    await waitFor(() => expect(host.controller.menuResume).toHaveBeenCalledOnce());
    Reflect.deleteProperty(document, 'visibilityState');
  });

  it('requests a shared pause when the global menu opens in a room', async () => {
    roomOverride.enabled = true;
    renderGame('/g/game?room=room-1&test');
    await readyPlayFrame();
    roomOverride.session.send.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Global menu' }));
    await waitFor(() => expect(roomOverride.session.send).toHaveBeenCalledWith({ t: 'match.pause.request' }));
  });

  // #1326: the editor's menu is a paused modal too, so a solo game must not keep running behind it.
  it('sends menu resume for editor play but not after switching to a tool in the menu', async () => {
    renderGame('/g/game?mode=edit');
    await readyPlayFrame(undefined, false, ['select'], false);
    host.controller.pause.mockClear();
    host.controller.resume.mockClear();

    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    await waitFor(() => expect(host.controller.pause).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    await waitFor(() => expect(host.controller.resume).toHaveBeenCalledOnce());
    expect(host.controller.menuResume).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.click(within(screen.getByRole('toolbar', { name: 'Tools' })).getByRole('button', { name: 'Select' }));
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));

    expect(host.controller.menuResume).toHaveBeenCalledOnce();
  });

  it('keeps the editor game paused until both the global and game menus are closed', async () => {
    renderGame('/g/game?mode=edit');
    await readyPlayFrame(undefined, false, ['select'], false);
    host.controller.pause.mockClear();
    host.controller.resume.mockClear();

    fireEvent.click(screen.getByRole('button', { name: 'Global menu' }));
    expect(host.controller.pause).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    expect(host.controller.pause).toHaveBeenCalledOnce();
    expect(host.controller.resume).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Global menu' }));
    expect(host.controller.resume).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    expect(host.controller.resume).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.click(screen.getByRole('button', { name: 'Global menu' }));
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    expect(host.controller.resume).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Global menu' }));
    expect(host.controller.pause).toHaveBeenCalledTimes(2);
    expect(host.controller.resume).toHaveBeenCalledTimes(2);
  });

  it('keeps editor play paused when returning from the catalogue with the global menu open', async () => {
    renderGame('/g/game?mode=edit');
    await readyPlayFrame(undefined, false, ['select'], false);

    fireEvent.click(screen.getByRole('button', { name: 'Open catalogue' }));
    await screen.findByTestId('catalogue-child');
    fireEvent.click(screen.getByRole('button', { name: 'Global menu' }));
    host.controller.resume.mockClear();

    fireEvent.click(screen.getByRole('button', { name: 'Return to editor' }));
    await waitFor(() => expect(screen.queryByTestId('catalogue-child')).not.toBeInTheDocument());
    expect(host.controller.resume).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Global menu' }));
    expect(host.controller.resume).toHaveBeenCalledOnce();
  });

  it('opens the menu without pausing a room game', async () => {
    renderGame('/g/game?room=room-1&test');
    await readyPlayFrame();

    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));

    expect(screen.getByRole('group', { name: 'Menu' })).toBeVisible();
    expect(host.controller.pause).not.toHaveBeenCalled();
  });

  it('holds a room departure that happens before the game frame mounts', async () => {
    roomOverride.enabled = true;
    let finishGrant!: (value: { grant: string }) => void;
    editorApi.requestDraftGrant.mockReturnValueOnce(new Promise((resolve) => (finishGrant = resolve)));
    renderGame('/g/game?room=room-1&test');
    await waitFor(() => expect(editorApi.requestDraftGrant).toHaveBeenCalled());
    act(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
      Reflect.deleteProperty(document, 'visibilityState');
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(roomOverride.session.send).toHaveBeenCalledWith({ t: 'match.pause.request', away: true });
    await act(async () => finishGrant({ grant: 'test-grant' }));
    await readyPlayFrame();
    expect(await screen.findByRole('dialog', { name: 'Paused' })).toBeVisible();
    expect(host.controller.pause).toHaveBeenCalled();
  }, 15_000);

  it('keeps an away player paused when a peer resumes the room', async () => {
    roomOverride.enabled = true;
    renderGame('/g/game?room=room-1&test');
    await readyPlayFrame();
    act(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
      roomOverride.update(true);
    });
    expect(await screen.findByRole('dialog', { name: 'Paused' })).toBeVisible();
    act(() => roomOverride.setConnected(false));
    expect(screen.getByRole('button', { name: 'Resume' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    expect(screen.getByRole('dialog', { name: 'Paused' })).toBeVisible();
    act(() => roomOverride.setConnected(true));
    act(() => {
      Reflect.deleteProperty(document, 'visibilityState');
      document.dispatchEvent(new Event('visibilitychange'));
      roomOverride.update(false);
    });
    expect(screen.getByRole('dialog', { name: 'Paused' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Paused' })).not.toBeInTheDocument());
    act(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
      roomOverride.update(true);
    });
    expect(await screen.findByRole('dialog', { name: 'Paused' })).toBeVisible();
    act(() => {
      Reflect.deleteProperty(document, 'visibilityState');
      document.dispatchEvent(new Event('visibilitychange'));
    });
    const edit = within(screen.getByRole('dialog', { name: 'Paused' })).getByRole('button', { name: 'Edit' });
    expect(edit).toBeEnabled();
    roomOverride.session.send.mockClear();
    fireEvent.click(edit);
    expect(roomOverride.session.send).toHaveBeenCalledWith({ t: 'match.resume.request' });
    expect(screen.queryByRole('group', { name: 'Menu' })).not.toBeInTheDocument();
    act(() => roomOverride.update(false));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Paused' })).not.toBeInTheDocument());
  }, 15_000);

  it('exposes live game state directly under the test hook', async () => {
    const baseHost: OgmHost = {
      version: 1,
      route: () => '/g/game',
      navigate: vi.fn(),
      register: vi.fn(),
      get: vi.fn(),
      snapshot: () => ({ route: '/g/game', registered: [] }),
    };
    window.__ogmHost = baseHost;
    renderGame('/g/game?test');

    await waitFor(() =>
      expect((window.__ogmHost as OgmHost & { game?: { headRev: number; mode: string } }).game).toMatchObject({
        headRev: 4,
        mode: 'play',
      }),
    );
    const game = (window.__ogmHost as OgmHost & { game?: { captureReplay?: () => Promise<unknown> } }).game;
    expect(game?.captureReplay).toBeTypeOf('function');
    expect(await game?.captureReplay?.()).toBeUndefined();
  });

  it('does not let a room watcher ask for a change', async () => {
    window.__ogmHost = {
      version: 1,
      route: () => '/g/game',
      navigate: vi.fn(),
      register: vi.fn(),
      get: vi.fn(),
      snapshot: () => ({ route: '/g/game', registered: [] }),
    };
    renderGame('/g/game?test');
    const room = await waitFor(() => {
      const current = (window.__ogmHost as OgmHost & { room?: { fake: { emit(message: unknown): void } } }).room;
      expect(current).toBeDefined();
      return current!;
    });
    room.fake.emit({
      t: 'welcome',
      you: { userId: 'watcher', playerIndex: 1, sessionId: 'watcher-session' },
      state: {
        protocol: 1,
        pin: { gameId: 'game', branchId: 'main', buildId: 'build' },
        ownerId: 'owner',
        editorSessionId: 'owner-session',
        phase: 'playing',
        phaseAt: 1_000,
        playRev: 5,
        lastRev: 5,
        maxPlayers: 4,
        members: {},
        presence: { selection: [], privateMode: false },
      },
    });
    await waitFor(() => expect((window.__ogmHost as OgmHost & { game?: { mode: string } }).game?.mode).toBe('play'));

    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    expect(screen.getByRole('button', { name: 'Edit' })).toBeDisabled();
    const ask = screen.getByRole('button', { name: 'Ask for a change' });
    expect(ask).toBeDisabled();
    fireEvent.click(ask);

    expect(useDock.getState().draft).toBeUndefined();
  }, 10_000);

  it('drives watcher revisions and modes through the fake room hook', async () => {
    const baseHost: OgmHost = {
      version: 1,
      route: () => '/g/game',
      navigate: vi.fn(),
      register: vi.fn(),
      get: vi.fn(),
      snapshot: () => ({ route: '/g/game', registered: [] }),
    };
    window.__ogmHost = baseHost;
    renderGame('/g/game?test');
    type FakeRoom = {
      fake: {
        emit(message: unknown): void;
        setState(state: object): void;
      };
    };
    const room = await waitFor(() => {
      const current = (window.__ogmHost as OgmHost & { room?: FakeRoom }).room;
      expect(current).toBeDefined();
      return current!;
    });

    room.fake.emit({
      t: 'welcome',
      you: { userId: 'watcher', playerIndex: 1, sessionId: 'watcher-session' },
      state: {
        protocol: 1,
        pin: { gameId: 'game', branchId: 'main', buildId: 'build' },
        ownerId: 'owner',
        editorSessionId: 'owner-session',
        phase: 'editing',
        phaseAt: 1_000,
        playRev: 5,
        lastRev: 5,
        maxPlayers: 4,
        members: {},
        presence: { selection: [], privateMode: false },
      },
    });
    room.fake.emit({
      t: 'design.tx',
      tx: { branchId: 'main', rev: 8, baseRev: 7, actor: 'owner', kind: 'manual', patches: [] },
    });
    await waitFor(() => expect(host.controller.camera).toHaveBeenCalledWith('follow'));
    room.fake.setState({ phase: 'playing', phaseAt: 2_000 });

    await waitFor(() =>
      expect((window.__ogmHost as OgmHost & { game?: { headRev: number; mode: string } }).game).toMatchObject({
        headRev: 8,
        mode: 'play',
      }),
    );
    expect(editorApi.acquireLease).not.toHaveBeenCalled();

    act(() => {
      host.mountGameFrame.mock.calls.at(-1)?.[0]?.onSaveWrite?.({ saveSchemaVersion: 1, data: {} });
      room.fake.emit({ t: 'ended', reason: 'host-left' });
    });
    expect(await screen.findByText(/Last autosave/)).toBeVisible();
  });

  it.each(['player', 'creator'] as const)(
    'keeps a %s who cannot edit the game in play while their room is in its editing phase',
    async (capability) => {
      /* open-games #1528 (2026-12-10): a room starts in its editing phase; following it wrote `?mode=edit`, a creator
       page, so the router sent every player who hosted or joined a room to the games list, and a creator hosting a
       game it cannot edit swapped `mode=edit` and `mode=play` with the access effect thousands of times. */
      session.capability = capability;
      editorApi.getGame.mockResolvedValue({ id: 'game', title: 'Blobs', ownerId: 'other', visibility: 'listed' });
      window.__ogmHost = {
        version: 1,
        route: () => '/g/game',
        navigate: vi.fn(),
        register: vi.fn(),
        get: vi.fn(),
        snapshot: () => ({ route: '/g/game', registered: [] }),
      };
      searchHistory.length = 0;
      renderGame('/g/game?test');
      type FakeRoom = { fake: { emit(message: unknown): void } };
      const room = await waitFor(() => {
        const current = (window.__ogmHost as OgmHost & { room?: FakeRoom }).room;
        expect(current).toBeDefined();
        return current!;
      });

      room.fake.emit({
        t: 'welcome',
        you: { userId: session.userId, playerIndex: 0, sessionId: 'player-session' },
        state: {
          protocol: 1,
          pin: { gameId: 'game', branchId: 'main', buildId: 'build' },
          ownerId: session.userId,
          editorSessionId: 'player-session',
          phase: 'editing',
          phaseAt: 1_000,
          playRev: 0,
          lastRev: 0,
          maxPlayers: 4,
          members: {},
          presence: { selection: [], privateMode: false },
        },
      });

      await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
      await new Promise((resolve) => setTimeout(resolve, 50));
      /* The app router sends a player on `?mode=edit` to the games list, so the URL must never carry it. */
      expect(searchHistory.filter((search) => search.includes('mode=edit'))).toEqual([]);
    },
  );

  it('edits and saves the running lighting when the selected map is not loaded in the game', async () => {
    renderGame('/g/game?mode=edit&scene=hall-of-statues');
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
    const onState = host.mountGameFrame.mock.calls.at(-1)?.[0]?.onState;
    act(() =>
      onState?.({
        bridgeState: 'ready',
        dropped: 0,
        manifest: {
          id: 'cellar',
          capabilities: [],
          palette: { categories: [], items: [] },
          tools: [],
        },
        hd2d: { doc: HD2D_FOREST_DEFAULTS },
      }),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Visuals' }));
    const panel = within(screen.getByRole('region', { name: 'Visuals' }));
    const rays = panel.getByRole('slider', { name: 'God rays' });
    await waitFor(() => expect(rays).toBeEnabled());
    fireEvent.change(rays, { target: { value: '0.41' } });
    await waitFor(() =>
      expect(host.controller.applyHd2d).toHaveBeenCalledWith(
        expect.objectContaining({
          lighting: expect.objectContaining({ shafts: expect.objectContaining({ intensity: 0.41 }) }),
        }),
        undefined,
      ),
    );
    expect(editorApi.getEditorBaseline).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Save as default' }));
    await waitFor(() =>
      expect(fallbackAdmission.admitJob).toHaveBeenCalledWith(
        expect.objectContaining({
          plan: expect.objectContaining({ summary: expect.stringContaining('the scene the editor shows') }),
        }),
      ),
    );
  });

  it('preserves Detailed lighting edits while returning to an open Map without rail defaults', async () => {
    editorApi.getBuildDesign.mockRejectedValue(new Error('Build defaults unavailable'));
    renderGame('/g/game?mode=edit&scene=cellar');
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
    const onState = host.mountGameFrame.mock.calls.at(-1)?.[0]?.onState;
    const frame = {
      bridgeState: 'ready' as const,
      dropped: 0,
      manifest: {
        id: 'cellar',
        capabilities: [],
        palette: { categories: [], items: [] },
        tools: [],
        editorPanels: [{ id: 'map', controls: [] }],
      },
    };
    act(() => onState?.({ ...frame, hd2d: { doc: HD2D_FOREST_DEFAULTS } }));
    const openDetails = async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Detailed lighting' }));
      return within(await screen.findByRole('dialog', { name: 'Detailed lighting' }));
    };
    const details = await openDetails();
    fireEvent.change(details.getByRole('slider', { name: 'Brightness' }), { target: { value: '0.41' } });
    await waitFor(() => expect(host.controller.applyHd2d).toHaveBeenCalled());
    const edited = host.controller.applyHd2d.mock.lastCall?.[0];
    act(() => onState?.({ ...frame, hd2d: { doc: edited } }));

    fireEvent.click(details.getByRole('button', { name: 'Close detailed lighting' }));
    expect(screen.getByRole('textbox', { name: 'Map draft' })).toBeVisible();

    const reopened = await openDetails();
    expect(reopened.getByRole('slider', { name: 'Brightness' })).toHaveValue('0.41');
    expect(reopened.getByRole('button', { name: 'Reset lighting' })).toBeEnabled();
    expect(reopened.getByRole('button', { name: 'Save lighting' })).toBeEnabled();
  });

  it('opens declared developer panels and dispatches actions in edit mode', async () => {
    host.mountGameFrame.mockImplementationOnce(() => host.controller);
    editorApi.getDesignSnapshot.mockResolvedValue({
      rev: 4,
      buildId: 'build',
      doc: { schemaVersion: 1, globals: { 'hero.speed': 4 }, entities: {} },
    });
    let resolveDefaults!: () => void;
    editorApi.getBuildDesign.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveDefaults = () =>
            resolve({
              rev: 0,
              buildId: 'build',
              doc: { schemaVersion: 1, globals: { 'hero.speed': 1 }, entities: {} },
            });
        }),
    );
    renderGame('/g/game?mode=edit');
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled(), { timeout: 10000 });
    const manifest = {
      id: 'cellar',
      sdk: '^1',
      title: 'Goblin Cellar',
      inputs: { actions: {} },
      presentation: { orientation: 'any', minLogical: { w: 320, h: 180 }, fit: 'responsive' },
      view: 'main',
      dimension: '2d',
      capabilities: [],
      palette: { categories: [], items: [] },
      tools: [],
      gizmos: {},
      saves: false,
      overrides: { aliases: {}, retired: [] },
      scenarios: ['test'],
      controls: [
        {
          id: 'hero.speed',
          label: 'Speed',
          scope: 'global',
          path: '/globals/hero.speed',
          widget: { kind: 'slider', min: 0, max: 10 },
          default: 1,
        },
      ],
      editorPanels: [
        { id: 'map', controls: [] },
        { id: 'arena', controls: ['hero.speed'], actions: [{ id: 'enemy.clear', label: 'Clear all' }] },
      ],
    };
    const onState = host.mountGameFrame.mock.calls.at(-1)?.[0]?.onState;
    act(() => onState?.({ bridgeState: 'ready', dropped: 0, manifest }));
    const strip = within(await screen.findByRole('group', { name: 'Scenes and assets' }));
    const testScene = await strip.findByRole('button', { name: /^Test,/ });
    expect(testScene).toBeVisible();
    const tools = within(screen.getByRole('toolbar', { name: 'Tools' }));
    await waitFor(() => expect(tools.getByRole('button', { name: 'Scenes' })).toBeEnabled());
    act(() => onState?.({ bridgeState: 'ready', dropped: 0, manifest, editorPanels: { map: { visible: false } } }));
    expect(tools.getByRole('button', { name: 'Scenes' })).toBeDisabled();
    expect(testScene).not.toBeInTheDocument();
    await act(async () => resolveDefaults());
    fireEvent.click(await screen.findByRole('button', { name: 'Arena' }, { timeout: 5000 }));
    fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
    expect(host.controller.setMode).toHaveBeenCalledWith('edit');
    expect(host.controller.editorAction).toHaveBeenCalledWith('enemy.clear');
    const actionOrder = host.controller.editorAction.mock.invocationCallOrder.at(-1)!;
    const modeCalls = host.controller.setMode.mock.calls;
    const modeOrders = host.controller.setMode.mock.invocationCallOrder;
    const before =
      modeOrders
        .map((order, index) => ({ order, index }))
        .filter(({ order }) => order < actionOrder)
        .at(-1)?.index ?? -1;
    const after = modeOrders.findIndex((order) => order > actionOrder);
    expect(modeCalls[before]).toEqual(['edit']);
    expect(modeCalls[after]).toEqual(['play']);
    fireEvent.click(screen.getByRole('button', { name: 'Save as default' }));
    await waitFor(() =>
      expect(fallbackAdmission.admitJob).toHaveBeenCalledWith(
        expect.objectContaining({
          plan: expect.objectContaining({ summary: expect.stringContaining('hero.speed') }),
        }),
      ),
    );
    let finishSave!: (result: { ok: true; rev: number }) => void;
    editorApi.postTransaction.mockImplementationOnce(() => new Promise((resolve) => (finishSave = resolve)));
    fireEvent.click(screen.getByRole('button', { name: 'Revert' }));
    await waitFor(() =>
      expect(editorApi.postTransaction).toHaveBeenCalledWith(
        'game',
        expect.anything(),
        expect.objectContaining({
          commands: [expect.objectContaining({ op: 'reset', control: 'hero.speed' })],
        }),
        undefined,
      ),
    );
    await waitFor(() => expect(arenaPlay()).toBeDisabled());
    fireEvent.click(arenaPlay());
    fireEvent.click(screen.getByRole('button', { name: 'Back to games' }));
    fireEvent.click(screen.getByRole('button', { name: 'Resources' }));
    const menuButton = screen.getByRole('button', { name: 'Menu' });
    fireEvent.click(menuButton);
    const menu = within(screen.getByRole('group', { name: 'Menu' }));
    expect(menu.getByRole('button', { name: 'Play' })).toBeDisabled();
    fireEvent.click(menuButton);
    expect(screen.getByTestId('location-search')).toHaveTextContent('mode=edit');
    expect(editorApi.releaseLease).not.toHaveBeenCalled();
    await act(async () => finishSave({ ok: true, rev: 5 }));
    await waitFor(() => expect(arenaPlay()).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Resources' }));
    expect(await screen.findByRole('heading', { name: 'Resources destination' })).toBeVisible();
  }, 15000);

  it('keeps Play disabled while a placement finishes after closing Arena', async () => {
    const setPlayMode = vi.spyOn(gamepad, 'setPlayMode');
    let resolve!: (position: [number, number, number]) => void;
    host.controller.project.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    );
    host.mountGameFrame.mockImplementationOnce(() => host.controller);
    editorApi.getDesignSnapshot.mockResolvedValue({
      rev: 4,
      buildId: 'build',
      doc: { schemaVersion: 1, globals: {}, entities: {} },
    });
    editorApi.getBuildDesign.mockResolvedValue({
      rev: 0,
      buildId: 'build',
      doc: { schemaVersion: 1, globals: {}, entities: {} },
    });
    const { container } = renderGame('/g/game?mode=edit');
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
    const manifest = {
      id: 'arena-game',
      sdk: '^1',
      title: 'Arena',
      inputs: { actions: {} },
      presentation: { orientation: 'any', minLogical: { w: 320, h: 180 }, fit: 'responsive' },
      view: 'main',
      dimension: '2d',
      capabilities: [],
      palette: { categories: [], items: [] },
      tools: [],
      gizmos: {},
      saves: false,
      overrides: { aliases: {}, retired: [] },
      editorPanels: [{ id: 'arena', controls: [], arena: { enemies: [{ id: 'slime', label: 'Slime' }] } }],
    };
    act(() => host.mountGameFrame.mock.calls.at(-1)?.[0]?.onState?.({ bridgeState: 'ready', dropped: 0, manifest }));
    fireEvent.click(await screen.findByRole('button', { name: 'Arena' }));
    fireEvent.click(screen.getByRole('button', { name: 'Slime' }));
    fireEvent.click(screen.getByLabelText('Arena placement'), { clientX: 50, clientY: 50 });
    fireEvent.click(screen.getByRole('button', { name: 'Arena' }));
    expect(arenaPlay()).toBeDisabled();
    await act(async () => resolve([3, 0, 8]));
    await waitFor(() => expect(arenaPlay()).toBeEnabled());
    expect(host.controller.editorArena).toHaveBeenLastCalledWith({
      phase: 'close',
      layout: [expect.objectContaining({ enemy: 'slime', position: [3, 0, 8] })],
    });
    const iframe = document.createElement('iframe');
    container.querySelector('.game-frame')!.append(iframe);
    const focus = () => iframe.focus();
    host.controller.focusGame.mockImplementationOnce(focus).mockImplementationOnce(focus);
    fireEvent.click(screen.getByRole('button', { name: 'Arena' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove Slime (3, 0, 8)' }));
    fireEvent.click(arenaPlay());
    expect(host.controller.editorArena).toHaveBeenLastCalledWith({ phase: 'play', layout: [] });
    expect(host.controller.setMode).toHaveBeenLastCalledWith('play');
    expect(setPlayMode).toHaveBeenLastCalledWith(true);
    expect(iframe).toHaveFocus();

    fireEvent.click(screen.getByRole('button', { name: 'Open catalogue' }));
    await screen.findByTestId('catalogue-child');
    expect(setPlayMode).toHaveBeenLastCalledWith(false);
    const returnToEditor = screen.getByRole('button', { name: 'Return to editor' });
    returnToEditor.focus();
    fireEvent.click(returnToEditor);
    await waitFor(() => expect(screen.queryByTestId('catalogue-child')).not.toBeInTheDocument());
    expect(setPlayMode).toHaveBeenLastCalledWith(true);
    expect(iframe).toHaveFocus();
  }, 15000);

  it('returns keyboard focus to the running arena when the editor menus close', async () => {
    const { container } = renderGame('/g/game?mode=edit');
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
    const manifest = {
      id: 'arena-game',
      sdk: '^1',
      title: 'Arena',
      inputs: { actions: {} },
      presentation: { orientation: 'any', minLogical: { w: 320, h: 180 }, fit: 'responsive' },
      view: 'main',
      dimension: '2d',
      capabilities: [],
      palette: { categories: [], items: [] },
      tools: [],
      gizmos: {},
      saves: false,
      editorPanels: [{ id: 'arena', controls: [], arena: { enemies: [{ id: 'slime', label: 'Slime' }] } }],
    };
    act(() => host.mountGameFrame.mock.calls.at(-1)?.[0]?.onState?.({ bridgeState: 'ready', dropped: 0, manifest }));
    const iframe = document.createElement('iframe');
    container.querySelector('.game-frame')!.append(iframe);
    const focus = () => iframe.focus();
    host.controller.focusGame.mockImplementationOnce(focus).mockImplementationOnce(focus);
    fireEvent.click(await screen.findByRole('button', { name: 'Arena' }));
    fireEvent.click(screen.getByRole('button', { name: 'Slime' }));
    fireEvent.click(arenaPlay());
    expect(iframe).toHaveFocus();

    const menu = screen.getByRole('button', { name: 'Menu' });
    const globalMenu = screen.getByRole('button', { name: 'Global menu' });
    menu.focus();
    fireEvent.click(menu);
    expect(host.controller.setMode).toHaveBeenLastCalledWith('edit');
    fireEvent.click(globalMenu);
    fireEvent.click(menu);
    expect(menu).toHaveFocus();
    expect(host.controller.pause).toHaveBeenCalledOnce();
    expect(host.controller.resume).not.toHaveBeenCalled();

    fireEvent.click(globalMenu);
    expect(host.controller.resume).toHaveBeenCalledOnce();
    expect(host.controller.setMode).toHaveBeenLastCalledWith('play');
    expect(iframe).toHaveFocus();
    expect(host.controller.editorArena).toHaveBeenLastCalledWith({ phase: 'play', layout: [] });
    expect(container.querySelector('.game-screen.is-editing')).toBeVisible();
  });

  it('offers a rollback retry after the game hides the arena and its close fails', async () => {
    let receive!: (failure: {
      phase: 'edit' | 'play' | 'reset' | 'close';
      operationId: string;
      message: string;
    }) => void;
    host.controller.onArenaError.mockImplementationOnce((callback) => ((receive = callback), vi.fn()));
    let applied!: (result: { phase: 'reset' | 'close'; operationId: string }) => void;
    host.controller.onArenaApplied.mockImplementationOnce((callback) => ((applied = callback), vi.fn()));
    host.controller.editorArena
      .mockReturnValueOnce('edit-1')
      .mockReturnValueOnce('close-1')
      .mockReturnValueOnce('retry-1');
    const { container } = renderGame('/g/game?mode=edit');
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
    const manifest = {
      id: 'arena-game',
      sdk: '^1',
      title: 'Arena',
      inputs: { actions: {} },
      presentation: { orientation: 'any', minLogical: { w: 320, h: 180 }, fit: 'responsive' },
      view: 'main',
      dimension: '2d',
      capabilities: [],
      palette: { categories: [], items: [] },
      tools: [],
      gizmos: {},
      saves: false,
      overrides: { aliases: {}, retired: [] },
      editorPanels: [{ id: 'arena', controls: [], arena: { enemies: [{ id: 'slime', label: 'Slime' }] } }],
    };
    act(() => host.mountGameFrame.mock.calls.at(-1)?.[0]?.onState?.({ bridgeState: 'ready', dropped: 0, manifest }));
    fireEvent.click(await screen.findByRole('button', { name: 'Arena' }));
    fireEvent.click(screen.getByRole('button', { name: 'Slime' }));
    act(() =>
      host.mountGameFrame.mock.calls.at(-1)?.[0]?.onState?.({
        bridgeState: 'ready',
        dropped: 0,
        manifest,
        editorPanels: { arena: { visible: false } },
      }),
    );
    expect(screen.queryByRole('button', { name: 'Arena' })).not.toBeInTheDocument();
    expect(arenaPlay()).toBeDisabled();
    act(() => receive({ phase: 'close', operationId: 'close-1', message: 'restore failed' }));
    await waitFor(() => expect(container.querySelector('.game-screen.is-editing')).toBeVisible());
    const retry = screen.getByRole('button', { name: 'Retry arena close' });
    expect(arenaPlay()).toBeDisabled();
    fireEvent.click(retry);
    expect(retry).toBeDisabled();
    expect(host.controller.editorArena).toHaveBeenLastCalledWith({ phase: 'close', layout: [] });
    act(() => applied({ phase: 'close', operationId: 'retry-1' }));
    expect(arenaPlay()).toBeEnabled();
  }, 15000);

  it.each(['legacy', 'live edit'])(
    'waits for arena close before entering %s play',
    async (editor) => {
      const liveEdit = editor === 'live edit';
      let applied!: (result: { phase: 'reset' | 'close'; operationId: string }) => void;
      host.controller.onArenaApplied.mockImplementationOnce((callback) => ((applied = callback), vi.fn()));
      host.controller.editorArena.mockImplementation(({ phase }) => `${phase}-1`);
      const { container } = renderGame('/g/game?mode=edit');
      await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
      const manifest = {
        id: 'arena-game',
        sdk: '^1',
        title: 'Arena',
        inputs: { actions: {} },
        presentation: { orientation: 'any', minLogical: { w: 320, h: 180 }, fit: 'responsive' },
        view: 'main',
        dimension: '2d',
        capabilities: liveEdit ? ['live-edit'] : [],
        palette: { categories: [], items: [] },
        tools: [],
        gizmos: {},
        saves: false,
        overrides: { aliases: {}, retired: [] },
        editorPanels: [{ id: 'arena', controls: [], arena: { enemies: [{ id: 'slime', label: 'Slime' }] } }],
      };
      act(() => host.mountGameFrame.mock.calls.at(-1)?.[0]?.onState?.({ bridgeState: 'ready', dropped: 0, manifest }));
      fireEvent.click(await screen.findByRole('button', { name: 'Arena' }));
      fireEvent.click(screen.getByRole('button', { name: 'Slime' }));
      const play = arenaPlay();
      if (liveEdit) {
        const preview = within(screen.getByRole('region', { name: 'Arena playtest' }));
        fireEvent.click(preview.getByRole('button', { name: 'Play' }));
        expect(host.controller.editorArena).toHaveBeenLastCalledWith({ phase: 'play', layout: [] });
        expect(host.controller.switchLiveMode).not.toHaveBeenCalledWith('play');
      } else fireEvent.click(play);
      fireEvent.click(play);
      expect(container.querySelector('.game-screen.is-editing')).toBeVisible();
      expect(play).toBeDisabled();
      expect(host.controller.editorArena).toHaveBeenLastCalledWith({ phase: 'close', layout: [] });
      expect(host.controller.switchLiveMode).not.toHaveBeenCalledWith('play');
      act(() => applied({ phase: 'close', operationId: 'close-1' }));
      await waitFor(() => expect(container.querySelector('.game-screen.is-playing')).toBeVisible());
      if (liveEdit) {
        expect(host.controller.switchLiveMode.mock.calls.map(([mode]) => mode)).toEqual(['edit', 'play']);
        expect(host.mountGameFrame).toHaveBeenCalledTimes(1);
      }
    },
    15000,
  );

  it('waits for arena close before following a room into play', async () => {
    let applied!: (result: { phase: 'reset' | 'close'; operationId: string }) => void;
    let resolvePlacement!: (position: [number, number, number]) => void;
    host.controller.onArenaApplied.mockImplementationOnce((callback) => ((applied = callback), vi.fn()));
    host.controller.editorArena
      .mockReturnValueOnce('edit-1')
      .mockReturnValueOnce('edit-2')
      .mockReturnValueOnce('close-1');
    host.controller.project.mockReturnValueOnce(new Promise((resolve) => (resolvePlacement = resolve)));
    window.__ogmHost = {
      version: 1,
      route: () => '/g/game',
      navigate: vi.fn(),
      register: vi.fn(),
      get: vi.fn(),
      snapshot: () => ({ route: '/g/game', registered: [] }),
    };
    const { container } = renderGame('/g/game?mode=edit&test');
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
    const manifest = {
      id: 'arena-game',
      sdk: '^1',
      title: 'Arena',
      inputs: { actions: {} },
      presentation: { orientation: 'any', minLogical: { w: 320, h: 180 }, fit: 'responsive' },
      view: 'main',
      dimension: '2d',
      capabilities: [],
      palette: { categories: [], items: [] },
      tools: [],
      gizmos: {},
      saves: false,
      overrides: { aliases: {}, retired: [] },
      editorPanels: [{ id: 'arena', controls: [], arena: { enemies: [{ id: 'slime', label: 'Slime' }] } }],
    };
    act(() => host.mountGameFrame.mock.calls.at(-1)?.[0]?.onState?.({ bridgeState: 'ready', dropped: 0, manifest }));
    fireEvent.click(await screen.findByRole('button', { name: 'Arena' }));
    fireEvent.click(screen.getByRole('button', { name: 'Slime' }));
    fireEvent.click(screen.getByLabelText('Arena placement'));
    const room = await waitFor(() => {
      const current = (
        window.__ogmHost as OgmHost & { room?: { fake: { setState(state: object): void; sent(): unknown[] } } }
      ).room;
      expect(current).toBeDefined();
      return current!;
    });
    act(() => room.fake.setState({ phase: 'playing', phaseAt: 2_000 }));
    expect(container.querySelector('.game-screen.is-editing')).toBeVisible();
    await act(async () => resolvePlacement([1, 0, 2]));
    await waitFor(() =>
      expect(host.controller.editorArena).toHaveBeenLastCalledWith(expect.objectContaining({ phase: 'close' })),
    );
    act(() => applied({ phase: 'close', operationId: 'close-1' }));
    await waitFor(() => expect(container.querySelector('.game-screen.is-playing')).toBeVisible());
    expect(room.fake.sent()).not.toContainEqual(expect.objectContaining({ t: 'phase' }));
  }, 15000);

  it('arms native palette assets only while editing the live canvas', async () => {
    useRealMap.enabled = true;
    host.mountGameFrame.mockImplementationOnce(() => host.controller);
    editorApi.getEditorScenes.mockResolvedValue({ scenes: [{ id: 'cave', rev: 1, author: 'owner' }] });
    editorApi.getEditorScene.mockResolvedValueOnce({
      rev: 1,
      doc: emptyScene('game', 'cave', 'smallscaleint'),
      author: 'owner',
      sprites: {},
    });
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(['editor', 'library', 'game'], {
      groups: [{ id: 'props', label: 'Props' }],
      packs: [{ id: 'pack', label: 'Pack' }],
      items: [{ id: 'chest', label: 'Chest', pack: 'pack', group: 'props', tag: 'Chest' }],
    });

    renderGame('/g/game?mode=edit', client);
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
    act(() => {
      host.mountGameFrame.mock.calls.at(-1)?.[0]?.onState?.({
        bridgeState: 'ready',
        dropped: 0,
        manifest: {
          id: 'cellar',
          sdk: '^1',
          title: 'Goblin Cellar',
          inputs: { actions: {} },
          presentation: { orientation: 'any', minLogical: { w: 320, h: 180 }, fit: 'responsive' },
          view: 'main',
          dimension: '2d',
          capabilities: [],
          palette: {
            categories: [
              { id: 'actors', label: 'Actors', kind: 'items' },
              { id: 'backdrops', label: 'Backdrops', kind: 'items' },
            ],
            items: [
              { prefab: 'skeleton', label: 'Skeleton', category: 'actors', thumbnail: 'art/skeleton.png' },
              {
                prefab: 'scenery-backdrop:skeleton',
                label: 'Skeleton',
                category: 'backdrops',
                thumbnail: 'art/skeleton.png',
              },
              {
                prefab: 'scenery-backdrop:forest',
                label: 'Forest',
                category: 'backdrops',
                thumbnail: 'art/forest.png',
              },
            ],
          },
          tools: ['select', 'place', 'brush', 'erase'],
          gizmos: {},
          playLabel: 'Enter crypt',
          saves: false,
          overrides: { aliases: {}, retired: [] },
        },
      });
    });

    const tools = within(screen.getByRole('toolbar', { name: 'Tools' }));
    expect(tools.getByRole('button', { name: 'Paint terrain' })).toBeDisabled();
    expect(tools.getByRole('button', { name: 'Erase' })).toBeDisabled();
    const strip = within(await screen.findByRole('group', { name: 'Scenes and assets' }));
    expect(strip.queryByRole('button', { name: 'Forest' })).not.toBeInTheDocument();
    const tile = await strip.findByRole('button', { name: 'Skeleton' });
    expect(tile.querySelector('img')).toHaveAttribute(
      'src',
      'http://127.0.0.1:10000/d/game/build/test-grant/art/skeleton.png',
    );
    expect(within(screen.getByRole('group', { name: 'Mode' })).getByRole('button', { name: 'Play' })).toBeVisible();
    fireEvent.click(tile);
    expect(tile).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(tools.getByRole('button', { name: 'Place' }));
    const editor = within(document.getElementById('edit-tool-panel')!);
    fireEvent.click(editor.getByRole('button', { name: 'Skeleton' }));
    expect(editor.getByRole('button', { name: 'Skeleton' })).toBeVisible();
    fireEvent.click(editor.getByRole('button', { name: 'Backdrops' }));
    expect(editor.getByRole('button', { name: 'Forest' })).toBeInTheDocument();
    fireEvent.click(await strip.findByRole('button', { name: /^Cave,/ }));
    expect(await screen.findByRole('region', { name: 'Map' })).toBeVisible();
    expect(editor.getByRole('button', { name: 'Backdrops', hidden: true })).not.toBeVisible();
    expect(strip.queryByRole('button', { name: 'Skeleton' })).not.toBeInTheDocument();
    fireEvent.click(strip.getByRole('button', { name: 'Chest' }));
    expect(within(screen.getByRole('dialog', { name: 'Map' })).getByRole('searchbox')).toHaveValue('Chest');
  }, 10_000);

  it('keeps a released placement while validation is pending during tool and header actions', async () => {
    let validate!: (result: { ok: true }) => void;
    host.controller.validatePlacement.mockImplementationOnce(() => new Promise((resolve) => (validate = resolve)));
    renderGame('/g/game?mode=edit');
    await readyPlayFrame(undefined, false, ['select', 'place'], false, [], {
      categories: [{ id: 'actors', label: 'Actors', kind: 'items' }],
      items: [{ prefab: 'skeleton', label: 'Skeleton', category: 'actors' }],
    });
    const tools = within(screen.getByRole('toolbar', { name: 'Tools' }));
    const place = tools.getByRole('button', { name: 'Place' });
    await waitFor(() => expect(place).toBeEnabled());
    fireEvent.click(place);
    fireEvent.pointerDown(await screen.findByRole('button', { name: 'Skeleton' }), { pointerId: 1 });
    const canvas = screen.getByLabelText('Editor canvas');
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 100, height: 100 } as DOMRect);
    fireEvent.pointerDown(canvas, { pointerId: 2, clientX: 25, clientY: 50 });
    fireEvent.pointerUp(canvas, { pointerId: 2, clientX: 25, clientY: 50 });
    expect(host.controller.validatePlacement).toHaveBeenCalledOnce();
    expect(editorApi.postTransaction).not.toHaveBeenCalled();

    fireEvent.click(tools.getByRole('button', { name: 'Select' }));
    expect(tools.getByRole('button', { name: 'Place' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(within(screen.getByRole('group', { name: 'Mode' })).getByRole('button', { name: 'Play' }));
    fireEvent.click(screen.getByRole('button', { name: 'Resources' }));
    expect(screen.getByTestId('location-search')).toHaveTextContent('mode=edit');

    await act(async () => validate({ ok: true }));
    await waitFor(() => expect(editorApi.postTransaction).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.getByText('Saved')).toBeInTheDocument());
    fireEvent.click(tools.getByRole('button', { name: 'Select' }));
    expect(tools.getByRole('button', { name: 'Select' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Resources' }));
    expect(await screen.findByRole('heading', { name: 'Resources destination' })).toBeVisible();
  });

  it.each([
    ['another palette pick', false],
    ['a quick asset pick', false],
    ['another canvas press', false],
    ['another canvas cancellation', false],
    ['a scene change', false],
    ['another palette pick', true],
    ['a quick asset pick', true],
    ['another canvas press', true],
    ['another canvas cancellation', true],
    ['a scene change', true],
  ])('keeps a released placement during %s (live: %s)', async (action, live) => {
    let validate!: (result: { ok: true }) => void;
    host.controller.validatePlacement.mockImplementationOnce(() => new Promise((resolve) => (validate = resolve)));
    editorApi.getEditorScenes.mockResolvedValue({ scenes: [{ id: 'cave', rev: 1, author: 'kevin' }] });
    const { container } = renderGame('/g/game?mode=edit');
    await readyPlayFrame(undefined, false, ['select', 'place'], false, live ? ['live-edit'] : [], {
      categories: [{ id: 'actors', label: 'Actors', kind: 'items' }],
      items: [
        {
          prefab: 'skeleton',
          label: 'Skeleton',
          category: 'actors',
          thumbnail: action === 'a quick asset pick' ? 'art/skeleton.png' : undefined,
        },
        {
          prefab: 'bat',
          label: 'Bat',
          category: 'actors',
          thumbnail: action === 'a quick asset pick' ? 'art/bat.png' : undefined,
        },
      ],
    });
    const tools = within(await screen.findByRole('toolbar', { name: 'Tools' }));
    await waitFor(() => expect(tools.getByRole('button', { name: 'Place' })).toBeEnabled());
    if (action === 'a quick asset pick') {
      const strip = within(screen.getByRole('group', { name: 'Scenes and assets' }));
      fireEvent.click(await strip.findByRole('button', { name: 'Skeleton' }));
    } else {
      fireEvent.click(tools.getByRole('button', { name: 'Place' }));
      fireEvent.pointerDown(await screen.findByRole('button', { name: 'Skeleton' }), { pointerId: 1 });
    }
    if (action === 'a scene change') {
      await waitFor(() => expect(tools.getByRole('button', { name: 'Scenes' })).toBeEnabled());
      fireEvent.click(tools.getByRole('button', { name: 'Scenes' }));
    }
    const canvas = screen.getByLabelText('Editor canvas');
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 100, height: 100 } as DOMRect);
    fireEvent.pointerDown(canvas, { pointerId: 2, clientX: 25, clientY: 50 });
    fireEvent.pointerUp(canvas, { pointerId: 2, clientX: 25, clientY: 50 });
    expect(host.controller.validatePlacement).toHaveBeenCalledOnce();

    if (action === 'another palette pick') {
      const palette = container.querySelector('.editor-palette')!;
      vi.spyOn(palette, 'getBoundingClientRect').mockReturnValue({
        left: 200,
        top: 200,
        width: 50,
        height: 50,
      } as DOMRect);
      const bat = screen.getByRole('button', { name: 'Bat' });
      fireEvent.pointerDown(bat, { pointerId: 3, pointerType: 'touch', clientX: 220, clientY: 220 });
      fireEvent.pointerMove(bat, { pointerId: 3, pointerType: 'touch', clientX: 50, clientY: 50 });
      fireEvent.pointerUp(bat, { pointerId: 3, pointerType: 'touch', clientX: 50, clientY: 50 });
    } else if (action === 'a quick asset pick') {
      const strip = within(screen.getByRole('group', { name: 'Scenes and assets' }));
      fireEvent.click(strip.getByRole('button', { name: 'Bat' }));
      expect(strip.getByRole('button', { name: 'Skeleton' })).toHaveAttribute('aria-pressed', 'true');
    } else if (action === 'another canvas press' || action === 'another canvas cancellation') {
      fireEvent.pointerDown(canvas, { pointerId: 3, clientX: 70, clientY: 50 });
      if (action === 'another canvas cancellation') fireEvent.pointerCancel(canvas, { pointerId: 3 });
      else fireEvent.pointerUp(canvas, { pointerId: 3, clientX: 70, clientY: 50 });
    } else {
      fireEvent.click(screen.getByRole('button', { name: 'Cave, changed by you, revision 1' }));
      expect(screen.getByTestId('location-search')).not.toHaveTextContent('scene=cave');
    }

    await act(async () => validate({ ok: true }));
    await waitFor(() => expect(editorApi.postTransaction).toHaveBeenCalledOnce());
    expect(editorApi.postTransaction.mock.calls[0]?.[2].commands).toEqual([
      expect.objectContaining({
        args: expect.objectContaining({ prefab: 'skeleton', props: { pose: { position: [80, 90, 0] } } }),
      }),
    ]);
  });

  it('opens the tools tray when the game only declares an additional tool', async () => {
    editorApi.getFallbackPalette.mockRejectedValue(new Error('unavailable'));
    renderGame('/g/game?mode=edit');
    await readyPlayFrame(undefined, false, ['sculpt'], false);

    const tools = within(screen.getByRole('toolbar', { name: 'Tools' }));
    await waitFor(() => expect(tools.getByRole('button', { name: 'Select' })).toBeEnabled());
    fireEvent.click(tools.getByRole('button', { name: 'Select' }));
    expect(screen.getByRole('button', { name: 'sculpt' })).toBeVisible();
  });

  it('keeps fallback placement disabled for a built side branch that cannot accept editor requests', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderGame('/g/game?mode=edit&v=b_side', client);
    await readyPlayFrame(undefined, false, ['select'], false);
    await waitFor(() => expect(client.getQueryState(['editor-fallback', 'game'])?.status).toBe('success'));

    const tools = within(screen.getByRole('toolbar', { name: 'Tools' }));
    expect(tools.getByRole('button', { name: 'Place' })).toBeDisabled();
    expect(tools.getByRole('button', { name: 'Select' })).toBeEnabled();
  });

  // The API files each save under the branch and build that wrote it; the player knows them only here.
  it('saves under the branch and build of the adopted snapshot', async () => {
    editorApi.getOptionalSaves.mockResolvedValue({ available: true, value: { slots: [] } });
    editorApi.putSave.mockResolvedValue({ revision: 1 });
    host.mountGameFrame.mockImplementationOnce((options) => {
      queueMicrotask(() =>
        options?.onState?.({
          bridgeState: 'ready',
          dropped: 0,
          manifest: {
            id: 'cellar',
            sdk: '^1',
            title: 'Goblin Cellar',
            inputs: { actions: {} },
            presentation: { orientation: 'any', minLogical: { w: 320, h: 180 }, fit: 'responsive' },
            view: 'main',
            dimension: '2d',
            capabilities: [],
            tools: [],
            gizmos: {},
            saves: true,
            saveSchema: 1,
            migratesFrom: 0,
            overrides: { aliases: {}, retired: [] },
          },
        }),
      );
      return host.controller;
    });
    renderGame();

    await waitFor(() => expect(host.controller.onSaveWrite).toHaveBeenCalled());
    await waitFor(() =>
      expect(editorApi.getOptionalSaves).toHaveBeenCalledWith('game', { schema: 1, migratesFrom: 0 }),
    );
    const save = { saveSchemaVersion: 1, data: { room: 'crypt' } };
    host.controller.onSaveWrite.mock.calls.at(-1)![0](save);

    await waitFor(() =>
      expect(editorApi.putSave).toHaveBeenCalledWith('game', 'auto', save, undefined, {
        branch: 'main',
        buildId: 'build',
      }),
    );
  });

  it('opens the asset picks only from the edit strip and searches for a chosen thumbnail', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(['editor', 'library', 'game'], {
      groups: [{ id: 'props', label: 'Props' }],
      packs: [{ id: 'pack', label: 'Pack' }],
      items: [{ id: 'chest', label: 'Chest', pack: 'pack', group: 'props', tag: 'Chest' }],
    });
    renderGame('/g/game?mode=edit', client);
    const strip = await screen.findByRole('group', { name: 'Scenes and assets' });
    const chest = within(strip).getByRole('button', { name: 'Chest' });
    expect(chest.querySelector('img')).toHaveAttribute('src', '/api/v1/games/game/editor/library/thumb?card=chest');
    expect(screen.queryByRole('dialog', { name: 'Map' })).not.toBeInTheDocument();
    chest.focus();
    fireEvent.click(chest);
    const dialog = screen.getByRole('dialog', { name: 'Map' });
    const search = within(dialog).getByRole('searchbox');
    expect(search).toHaveValue('Chest');
    init({ shouldFocusDOMNode: true });
    try {
      expect(search).toHaveFocus();
      for (const name of ['Type', 'Set', 'Tags', 'Props', 'Chest', 'Collapse panel']) {
        expect(fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })).toBe(true);
        expect(within(dialog).getByRole('button', { name })).toHaveFocus();
      }
      expect(fireEvent.keyDown(document.activeElement!, { key: 'Enter' })).toBe(true);
    } finally {
      destroy();
    }
    fireEvent.keyDown(search, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Map' })).not.toBeInTheDocument();
    expect(chest).toHaveFocus();
    const openSearch = screen.getByRole('button', { name: 'Search assets' });
    fireEvent.click(openSearch);
    expect(within(screen.getByRole('dialog', { name: 'Map' })).getByRole('searchbox')).toHaveValue('');
    expect(openSearch).toHaveAttribute('aria-expanded', 'true');
  });

  it('keeps the mounted game container when returning from edit to play', async () => {
    const { container } = renderGame('/g/game?mode=edit');
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
    const frame = container.querySelector('.game-frame');
    expect(frame).not.toBeNull();
    fireEvent.click(within(screen.getByRole('group', { name: 'Mode' })).getByRole('button', { name: 'Play' }));
    await waitFor(() => expect(container.querySelector('.game-screen')).toHaveClass('is-playing'));
    expect(container.querySelector('.game-frame')).toBe(frame);
    expect(host.mountGameFrame).toHaveBeenCalledOnce();
  });
});

it('shows the host Back action only while the game enables it', async () => {
  renderGame();
  await readyPlayFrame();
  expect(host.mountGameFrame.mock.calls.at(-1)?.[0]?.hostBack).toBe(true);
  expect(screen.queryByRole('button', { name: 'Choose mode' })).toBeNull();
  act(() =>
    host.mountGameFrame.mock.calls.at(-1)?.[0]?.onState?.({
      bridgeState: 'ready',
      dropped: 0,
      firstFrame: true,
      back: { enabled: true, label: 'Choose mode' },
    }),
  );
  expect(screen.getByRole('button', { name: 'Choose mode' })).toHaveClass('ogm-glass-orb', 'studio-back-button');
  fireEvent.click(screen.getByRole('button', { name: 'Choose mode' }));
  expect(host.controller.back).toHaveBeenCalledOnce();
  act(() =>
    host.mountGameFrame.mock.calls.at(-1)?.[0]?.onState?.({
      bridgeState: 'ready',
      dropped: 0,
      firstFrame: true,
      back: { enabled: false },
    }),
  );
  expect(screen.queryByRole('button', { name: 'Choose mode' })).toBeNull();
});

it('keeps the game Back clear of the live mode bar while playing', async () => {
  renderGame('/g/game?mode=play');
  await readyPlayFrame(undefined, false, [], false, ['live-edit']);
  act(() =>
    host.mountGameFrame.mock.calls.at(-1)?.[0]?.onState?.({
      bridgeState: 'ready',
      dropped: 0,
      firstFrame: true,
      back: { enabled: true, label: 'Choose mode' },
      manifest: {
        id: 'cellar',
        inputs: { actions: {} },
        capabilities: ['live-edit'],
        palette: { categories: [], items: [] },
        tools: [],
        gizmos: {},
        presentation: { minLogical: { w: 100, h: 100 } },
        dimension: '2d',
        view: 'main',
        saves: false,
      },
    }),
  );
  expect(screen.getByRole('button', { name: 'Choose mode' })).toHaveClass('edit-game-back');
  expect(screen.getByRole('group', { name: 'Mode' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Choose mode' }));
  expect(host.controller.back).toHaveBeenCalledOnce();
});

// #1668: music plays while a game loads, so the wait is never silent, then hands over to the game's own sound with a
// crossfade rather than a cut. Where the app plays the game's sound (iPhone) it waits for the game's first sound.
describe('loading music', () => {
  const shown = {
    bridgeState: 'ready' as const,
    dropped: 0,
    firstFrame: true,
    load: { phase: 'ready' as const, loaded: 1, total: 1, done: true },
  };
  const lastCall = () => music.set.mock.calls.at(-1);

  it('keeps menu music while edit access resolves, without flashing title music', async () => {
    let release!: (game: Awaited<ReturnType<typeof editorApi.getGame>>) => void;
    editorApi.getGame.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    renderGame('/g/game?mode=edit');
    await waitFor(() => expect(editorApi.getGame).toHaveBeenCalled());
    expect(music.set.mock.calls.some(([name]) => name === 'loading')).toBe(false);
    expect(music.set.mock.calls.some(([name]) => name === 'off')).toBe(false);
    act(() => release({ id: 'game', title: 'Goblin Cellar', ownerId: 'owner', canEdit: true }));
    await waitFor(() => expect(lastCall()?.[0]).toBe('editor'));
    expect(music.set.mock.calls.some(([name]) => name === 'loading')).toBe(false);
  });

  it('suppresses game music in the editor while preserving sound effects', async () => {
    renderGame('/g/game?mode=edit');
    await waitFor(() =>
      expect(host.controller.setEditorMusicMuted).toHaveBeenCalledWith(
        true,
        expect.objectContaining({ volume: 1, mute: false }),
      ),
    );
  });

  it('plays editor music while editing instead of loading music', async () => {
    renderGame('/g/game?mode=edit');
    await waitFor(() => expect(lastCall()?.[0]).toBe('editor'));
  });

  it('opens the editor with one click when the game detail is already fresh', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        const body = url.endsWith('/api/v1/games')
          ? { games: [{ id: 'game', title: 'Goblin Cellar', ownerId: 'owner', canEdit: true }] }
          : url.includes('/jobs')
            ? { jobs: [] }
            : { branches: [] };
        return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
      }),
    );
    const client = new QueryClient({ defaultOptions: queryClient.getDefaultOptions() });
    client.setQueryData(['game', 'game', 'owner', undefined], {
      id: 'game',
      title: 'Goblin Cellar',
      ownerId: 'owner',
      canEdit: true,
    });
    const router = createMemoryRouter(
      [
        {
          path: '/all',
          element: (
            <GameMenuProvider>
              <GamesScreen />
            </GameMenuProvider>
          ),
        },
        { path: '/g/:gameId', element: <GameMenuProvider>{gameRoute.element}</GameMenuProvider> },
        { path: '/', element: <h1>Title screen</h1> },
      ],
      { initialEntries: ['/all?spotlight=game'] },
    );
    render(
      <QueryClientProvider client={client}>
        <App router={router} />
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Goblin Cellar' }, { timeout: 10_000 }));
    expect(router.state.location).toMatchObject({ pathname: '/g/game', search: '?mode=edit' });
    await waitFor(() => expect(editorApi.getGame).toHaveBeenCalledWith('game'));
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled(), { timeout: 10_000 });
    expect(screen.getByRole('button', { name: 'Edit Goblin Cellar' })).toHaveAttribute('aria-busy', 'true');
    expect(music.set.mock.calls.some(([name]) => name === 'loading' || name === 'title')).toBe(false);
    act(() => host.mountGameFrame.mock.calls.at(-1)?.[0]?.onState?.(shown));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Edit Goblin Cellar' })).toBeNull());
    expect(screen.getByRole('region', { name: 'Play and edit' })).toHaveClass('is-editing');
    expect(screen.queryByText('Title screen')).toBeNull();
    expect(music.set.mock.calls.some(([name]) => name === 'loading' || name === 'title')).toBe(false);
  }, 30_000);

  it('offers retry without title music if edit access cannot be checked', async () => {
    editorApi.getGame.mockRejectedValueOnce(new Error('offline'));
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        const body = url.endsWith('/api/v1/games')
          ? { games: [{ id: 'game', title: 'Goblin Cellar', ownerId: 'owner', canEdit: true }] }
          : url.includes('/jobs')
            ? { jobs: [] }
            : { branches: [] };
        return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
      }),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const router = createMemoryRouter(
      [
        {
          path: '/all',
          element: (
            <GameMenuProvider>
              <GamesScreen />
            </GameMenuProvider>
          ),
        },
        { path: '/g/:gameId', element: <GameMenuProvider>{gameRoute.element}</GameMenuProvider> },
      ],
      { initialEntries: ['/all?spotlight=game'] },
    );
    render(
      <QueryClientProvider client={client}>
        <App router={router} />
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Goblin Cellar' }, { timeout: 10_000 }));
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }, { timeout: 10_000 }));
    await waitFor(() => expect(editorApi.getGame).toHaveBeenCalledTimes(2));
    expect(music.set.mock.calls.some(([name]) => name === 'loading' || name === 'title')).toBe(false);
  }, 30_000);

  it('keeps edit retry visible when re-attestation fails with cached game data', async () => {
    session.meError = true;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(['game', 'game', 'owner', undefined], { id: 'game', title: 'Goblin Cellar', canEdit: true });
    renderGame('/g/game?mode=edit', client);
    expect(await screen.findByRole('button', { name: 'Try again' }, { timeout: 10_000 })).toBeVisible();
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible();
    expect(music.set.mock.calls.some(([name]) => name === 'loading' || name === 'title')).toBe(false);
  }, 20_000);

  it('holds the list and its music until the edit frame is fully drawn', async () => {
    const ready = vi.fn();
    renderGame('/g/game?mode=edit', undefined, { holdingList: true, onEntryReady: ready });
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled(), { timeout: 10_000 });
    expect(ready).not.toHaveBeenCalled();
    expect(music.set).not.toHaveBeenCalled();
    expect(host.mountGameFrame).toHaveBeenCalledWith(expect.objectContaining({ gateEntryAudio: true }));
    act(() => host.mountGameFrame.mock.calls.at(-1)?.[0]?.onState?.({ ...shown, firstFrame: false }));
    expect(ready).not.toHaveBeenCalled();
    act(() => host.mountGameFrame.mock.calls.at(-1)?.[0]?.onState?.(shown));
    await waitFor(() => expect(ready).toHaveBeenCalled());
    expect(music.set).not.toHaveBeenCalled();
  }, 20_000);

  it('does not start play loading music while edit access is being checked', async () => {
    let resolveGame!: (game: { id: string; title: string; ownerId: string; canEdit: boolean }) => void;
    editorApi.getGame.mockReturnValue(
      new Promise((resolve) => {
        resolveGame = resolve;
      }),
    );
    renderGame('/g/game?mode=edit');
    expect(music.set.mock.calls.some(([name]) => name === 'loading')).toBe(false);
    await act(async () => resolveGame({ id: 'game', title: 'Goblin Cellar', ownerId: 'owner', canEdit: true }));
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
    expect(music.set.mock.calls.some(([name]) => name === 'loading')).toBe(false);
  });

  it("plays the game's loading track while it loads and fades out when the game is on screen", async () => {
    editorApi.getGame.mockResolvedValue({
      id: 'game',
      title: 'Goblin Cellar',
      ownerId: 'owner',
      canEdit: true,
      loadingMusicUrl: 'https://games.example.test/g/game/b1/media/cellar.mp3',
    });
    renderGame();
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
    await waitFor(() =>
      expect(lastCall()).toEqual([
        'loading',
        expect.any(Number),
        'https://games.example.test/g/game/b1/media/cellar.mp3',
      ]),
    );
    act(() => host.mountGameFrame.mock.calls.at(-1)?.[0]?.onState?.(shown));
    await waitFor(() => expect(lastCall()?.[0]).toBe('off'));
    expect(lastCall()?.[1]).toBeGreaterThan(0);
  });

  it("crossfades into the game's first sound where the app plays it, not merely when the game is drawn", async () => {
    host.hostOwnsGameAudio.mockReturnValue(true);
    renderGame();
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
    await waitFor(() => expect(lastCall()).toEqual(['loading', expect.any(Number), null]));
    act(() => host.mountGameFrame.mock.calls.at(-1)?.[0]?.onState?.(shown));
    expect(lastCall()?.[0]).toBe('loading');
    act(() => host.mountGameFrame.mock.calls.at(-1)?.[0]?.onAudioStart?.());
    await waitFor(() => expect(lastCall()?.[0]).toBe('off'));
  });

  it('plays the loading music again for the next game opened without leaving the screen', async () => {
    host.hostOwnsGameAudio.mockReturnValue(true);
    function OpenOther() {
      const navigate = useNavigate();
      return <button type="button" aria-label="Open other" onClick={() => navigate('/g/other')} />;
    }
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/g/game']}>
          <GameMenuProvider>
            <OpenOther />
            <Routes>
              <Route path="/g/:gameId" element={<GameScreen />} />
            </Routes>
          </GameMenuProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalledTimes(1));
    act(() => host.mountGameFrame.mock.calls.at(-1)?.[0]?.onAudioStart?.());
    await waitFor(() => expect(lastCall()?.[0]).toBe('off'));
    fireEvent.click(screen.getByRole('button', { name: 'Open other' }));
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(lastCall()?.[0]).toBe('loading'));
  });
});
