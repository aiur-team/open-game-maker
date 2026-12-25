import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router';
import { afterEach, beforeEach, vi } from 'vitest';
import type { GameFault } from '@ogm/contracts/browser';

import { GameMenuProvider, useGameMenu } from '../../app/GameMenu';
import type { GameFrameController } from '../../features/editor/frame';
import { MenuBugReportSheet } from '../../features/game-menu/BugReportSheet';
import type { RoomSessionSnapshot } from '../../features/room/session';
import { readyPlayFrame as readyFrame } from './play-frame.testing';
import type { SaveRecoveryApi } from './save-recovery';

vi.mock('./play-document', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./play-document')>()),
  replacePlayDocument: vi.fn(),
}));

type MockFrameState = {
  bridgeState: 'connecting' | 'ready' | 'error';
  dropped: number;
  firstFrame?: boolean;
  sceneLoading?: boolean;
  back?: { enabled: boolean; label?: string };
  runOptions?: { title: string; options: string[] };
  manifest?: unknown;
  editorPanels?: Record<string, { visible: boolean; values?: Record<string, unknown> }>;
  hd2d?: { doc: unknown; weather?: string };
  error?: string;
  errorCode?: string;
  load?: { phase: 'boot' | 'ready' | 'stream'; loaded: number; total: number; done: boolean };
};

type MockMountOptions = {
  hostBack?: boolean;
  wasmThreads?: boolean;
  canHandleGamepadStart?(): boolean;
  isHostMenuOpen?(): boolean;
  onPauseRequest?(): void;
  onRootRequest?(): void;
  onEvent?: Parameters<GameFrameController['onEvent']>[0];
  onSaveWrite?(payload: { saveSchemaVersion: number; data: unknown }): void;
  onState?(state: MockFrameState): void;
  onFault?(fault: GameFault): void;
  onLoadDone?(measurement: { ms: number; fetchedBytes: number; cachedBytes: number }): void;
  onLoadStalled?(measurement: { ms: number; fetchedBytes: number; cachedBytes: number }): void;
  onAudioStart?(): void;
  onRoomMessage?(message: { v: 1; id: string; t: string; payload: unknown }): void;
  startupRestore?(manifest: unknown): Promise<unknown>;
  onStartupRestoreSuccess?(): Promise<void>;
  onStartupRestored?(): void;
  resumeAfterStartup?(): boolean;
  canResume?(): boolean;
  failStartupOnRestoreError?: boolean;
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
  parseTransactionEvent: (event: { data: string }) => JSON.parse(event.data) as unknown,
  postTransaction: vi.fn(),
  postAnalyticsEvent: vi.fn(),
  putSave: vi.fn(),
  requestArtifactAccess: vi.fn(),
  releaseLease: vi.fn(),
  requestSceneGrant: vi.fn(),
  submitReapply: vi.fn(),
}));
const capability = vi.hoisted(() => ({ creator: true }));
const mapEditor = vi.hoisted(() => ({ real: false }));
vi.mock('../../lib/api/capability', () => ({
  useCreatorCapability: () => capability.creator && session.capability === 'creator',
  useCapability: () => ({ data: { requireGameGrants: false }, isSuccess: true }),
}));

const host = vi.hoisted(() => {
  const controller = {
    applyDesign: vi.fn(),
    applyHd2d: vi.fn(),
    editorAction: vi.fn(),
    loadScene: vi.fn().mockResolvedValue(undefined),
    editorArena: vi.fn(),
    focusGame: vi.fn(),
    project: vi.fn(),
    back: vi.fn(),
    camera: vi.fn(),
    captureReplay: vi.fn().mockResolvedValue(undefined),
    dispose: vi.fn(),
    onEvent: vi.fn<GameFrameController['onEvent']>(() => vi.fn()),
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
vi.mock('./recordPlay', () => ({ recordPlay: vi.fn().mockResolvedValue(undefined) }));
const playerSave = vi.hoisted(() => ({
  recovery: undefined as SaveRecoveryApi | undefined,
  resetRecoverySession: vi.fn(),
  start: vi.fn(async () => undefined),
}));
vi.mock('./player-saves', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./player-saves')>()),
  PlayerSaves: class {
    constructor(private scope: { userId: string; gameId: string }) {}
    start = playerSave.start;
    suspend = () => undefined;
    dispose = () => undefined;
    setReleaseId = () => undefined;
    resetRecoverySession = playerSave.resetRecoverySession;
    forManifest = () => this;
    get recovery() {
      return playerSave.recovery;
    }
    local = async () => undefined;
    protectUnversioned = async () => undefined;
    cloudList = (query: unknown) => editorApi.getOptionalSaves(this.scope.gameId, query, this.scope.userId);
    list = (_game: string, query: unknown) => this.cloudList(query);
    read = (_game: string, slot: string, revision?: number) =>
      editorApi.getSave(this.scope.gameId, slot, revision, this.scope.userId);
    write = (game: string, slot: string, save: unknown, head: unknown, context: unknown) =>
      editorApi.putSave(game, slot, save, head, context);
  },
}));
// MapEditor has its own tests for editing a scene; this stateful stand-in checks that navigation keeps it mounted.
vi.mock('../../features/editor/map/MapEditor', async (importOriginal) => {
  const { useState } = await import('react');
  const { MapEditor } = await importOriginal<typeof import('../../features/editor/map/MapEditor')>();
  function MapDraft() {
    const [draft, setDraft] = useState('original');
    return <input aria-label="Map draft" value={draft} onChange={(event) => setDraft(event.target.value)} />;
  }
  return {
    MapEditor: (props: Parameters<typeof MapEditor>[0]) => (mapEditor.real ? <MapEditor {...props} /> : <MapDraft />),
  };
});
// The real map editor draws its scene in WebGL; jsdom has no canvas, so the scene tests see only its frame.
vi.mock('../../features/editor/map/MapCanvas', () => ({
  MapCanvas: ({ children }: { children?: ReactNode }) => <div className="map-canvas">{children}</div>,
}));
/* The signed-in game maker who owns the default game; tests switch it to a player or another user. */
const session = vi.hoisted(() => ({
  userId: 'owner',
  capability: 'creator' as 'creator' | 'player',
  platformRole: 'none' as 'none' | 'qa' | 'admin',
  attested: true,
  meError: false,
  meErrorValue: undefined as unknown,
  askMe: vi.fn(),
}));
vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: session.userId, email: 'player@example.test' } } }),
}));
vi.mock('../admin/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../admin/api')>()),
  useAdminMe: () => ({
    data: { user: { id: session.userId }, capability: session.capability, platformRole: session.platformRole },
    attested: session.attested && !session.meError,
    isError: session.meError,
    error: session.meError ? (session.meErrorValue ?? new TypeError('Failed to fetch')) : null,
    refetch: session.askMe,
  }),
}));
const branchList = vi.hoisted(() => ({ value: undefined as Array<{ id: string; name: string }> | undefined }));
const roomOverride = vi.hoisted(() => ({
  enabled: false,
  update: (paused: boolean): void => void paused,
  cancel: (): void => undefined,
  setConnected: (connected: boolean): void => void connected,
  /** What the page knows of the room besides, such as its players. */
  setRoom: (more: Partial<RoomSessionSnapshot>): void => void more,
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
      const [more, setRoom] = React.useState<Partial<RoomSessionSnapshot>>({});
      roomOverride.update = setPaused;
      roomOverride.setConnected = setConnected;
      roomOverride.setRoom = setRoom;
      const snapshot = React.useMemo(
        () => ({
          status: connected ? 'connected' : 'connecting',
          phase: 'playing',
          members: {},
          ...(paused ? { matchPause: { by: 'owner', name: 'Owner' } } : {}),
          ...more,
        }),
        [paused, connected, more],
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
// The serialized transport has its own tests. Calls from other routes must stay out of this suite's fetch assertions.
vi.mock('./recordPlay', () => ({ recordPlay: vi.fn().mockResolvedValue(undefined) }));

import { useDock } from '../../features/build-chat/dock';
import { GameScreen } from './GameScreen';

export function GameMenuProbe({ showBugComposer }: { showBugComposer?: boolean }) {
  const { controls, open, setOpen, globalOpen, setGlobalOpen, hostsPlayMenu, moreHost } = useGameMenu();
  const navigate = useNavigate();
  const { search } = useLocation();
  return (
    <aside data-testid="game-menu-probe">
      {controls ? <span data-testid="menu-controls">{Object.keys(controls).join(',')}</span> : null}
      <button type="button" aria-label="Menu" onClick={() => setOpen(!open)} />
      <button type="button" aria-label="Global menu" onClick={() => setGlobalOpen(!globalOpen)} />
      {showBugComposer ? <button onClick={() => navigate('/g/game?v=side')}>Open side version</button> : null}
      {showBugComposer ? <button onClick={() => navigate('/g/game')}>Open main version</button> : null}
      {showBugComposer && globalOpen && controls?.bug ? (
        <MenuBugReportSheet bug={controls.bug} onBack={() => setGlobalOpen(false)} />
      ) : null}
      <button
        type="button"
        aria-label="Open catalogue"
        onClick={() => navigate({ pathname: '/g/game/assets', search })}
      />
      {/* Over a game to play the button opens the pause menu, and StudioMenu puts only the extras into its More page. */}
      {moreHost && controls ? createPortal(controls.extras, moreHost) : null}
      {open && controls && !hostsPlayMenu ? (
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
export const searchHistory: string[] = [];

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

/** The rows of the pause menu, one after the other. */
export function press(...names: string[]) {
  for (const name of names) fireEvent.click(screen.getByRole('button', { name }));
}

export function renderGame(
  entry = '/g/game',
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  {
    showBugComposer,
    routeProbe,
    ...props
  }: { holdingList?: boolean; onEntryReady?: () => void; showBugComposer?: boolean; routeProbe?: ReactNode } = {},
) {
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <GameMenuProvider>
          <GameMenuProbe showBugComposer={showBugComposer} />
          <LocationProbe />
          {routeProbe}
          <Routes>
            <Route path="/g/:gameId" element={<GameScreen {...props} />}>
              <Route path="versions" element={<div>Versions</div>} />
              <Route path="assets" element={<CatalogueProbe />} />
              <Route path="assets/scope" element={<div>Scope access page</div>} />
            </Route>
            <Route path="/all" element={<h1>Games destination</h1>} />
          </Routes>
        </GameMenuProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

export const readyPlayFrame = readyFrame.bind(null, host);

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  capability.creator = true;
  mapEditor.real = false;
  branchList.value = undefined;
  preview.mountSceneryPreview.mockReturnValue(host.controller);
  useDock.getState().reset();
  session.userId = 'owner';
  session.platformRole = 'none';
  session.capability = 'creator';
  session.attested = true;
  session.meError = false;
  session.meErrorValue = undefined;
  playerSave.recovery = undefined;
  editorApi.getGame.mockResolvedValue({ id: 'game', title: 'Goblin Cellar', ownerId: 'owner', canEdit: true });
  editorApi.requestArtifactAccess.mockResolvedValue({ allowed: true });
  editorApi.requestSceneGrant.mockResolvedValue({ grant: 'scene-grant' });
  editorApi.getPlaySnapshot.mockResolvedValue({
    id: 'snap_3',
    buildId: 'build',
    save: { saveSchemaVersion: 1, data: {} },
  });
  editorApi.getFallbackPalette.mockResolvedValue({ mode: 'request', palette: { categories: [], items: [] } });
  editorApi.getEditorPreviews.mockResolvedValue({ previews: [] });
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
  host.hostOwnsGameAudio.mockReturnValue(false);
  music.set.mockClear();
});

afterEach(() => {
  cleanup();
  sessionStorage.removeItem('ogm.away.game');
  sessionStorage.removeItem('ogm.away.player.["owner","game"]');
  Reflect.deleteProperty(document, 'visibilityState');
  roomOverride.enabled = false;
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete window.__ogmHost;
  delete window.__ogmSnapshot;
});

export function mockPublishedBuild() {
  editorApi.getOptionalPublished.mockResolvedValue({
    available: true,
    modified: true,
    value: { gameId: 'game', buildId: 'build', id: 'release' },
  });
}

export function mockAchievementWrites() {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({ newlyAwarded: true }));
  vi.stubGlobal('fetch', fetch);
  // Play and telemetry requests can arrive while the frame is mounting or unmounting.
  return () => fetch.mock.calls.filter(([url]) => typeof url === 'string' && url.includes('/achievements/'));
}

export {
  editorApi,
  capability,
  mapEditor,
  host,
  session,
  branchList,
  roomOverride,
  music,
  preview,
  fallbackAdmission,
  playerSave,
};
