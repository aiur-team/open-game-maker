import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useLayoutEffect, type ReactNode } from 'react';
import { createMemoryRouter, MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameFault } from '@ogm/contracts/browser';

import type { OgmHost } from '../../app/testHook';
import { GameMenuProvider, useGameMenu } from '../../app/GameMenu';
import { App } from '../../app/App';
import { queryClient } from '../../app/query';
import { bugContext } from '../../features/bug-report';
import type { GameFrameController } from '../../features/editor/frame';
import { BugComposer } from '../../features/game-menu/BugComposer';
import { ApiError } from '../../lib/api/client';
import * as gamepad from '../../lib/input/gamepad';
import { GamesScreen } from '../games/GamesScreen';
import { replacePlayDocument } from './play-document';
import { recordPlay } from './recordPlay';
import { route as gameRoute } from './route';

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
  onStartupRestored?(): void;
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
  postTransaction: vi.fn(),
  postAnalyticsEvent: vi.fn(),
  putSave: vi.fn(),
  releaseLease: vi.fn(),
  requestDraftGrant: vi.fn(),
  requestSceneGrant: vi.fn(),
  submitReapply: vi.fn(),
}));
const capability = vi.hoisted(() => ({ creator: true }));
const mapEditor = vi.hoisted(() => ({ real: false }));
vi.mock('../../lib/api/capability', () => ({
  useCreatorCapability: () => capability.creator && session.capability === 'creator',
  useCapability: () => ({ data: { requireGameGrants: false } }),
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
      const snapshot = React.useMemo(
        () => ({
          status: connected ? 'connected' : 'connecting',
          phase: 'playing',
          members: {},
          ...(paused ? { matchPause: { by: 'owner', name: 'Owner' } } : {}),
        }),
        [paused, connected],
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
import * as playRecording from './recordPlay';

function GameMenuProbe({ showBugComposer }: { showBugComposer?: boolean }) {
  const { controls, open, setOpen, globalOpen, setGlobalOpen } = useGameMenu();
  const navigate = useNavigate();
  return (
    <aside data-testid="game-menu-probe">
      {controls ? <span data-testid="menu-controls">{Object.keys(controls).join(',')}</span> : null}
      <button type="button" aria-label="Menu" onClick={() => setOpen(!open)} />
      <button type="button" aria-label="Global menu" onClick={() => setGlobalOpen(!globalOpen)} />
      {showBugComposer ? <button onClick={() => navigate('/g/game?v=side')}>Open side version</button> : null}
      {showBugComposer ? <button onClick={() => navigate('/g/game')}>Open main version</button> : null}
      {showBugComposer && globalOpen && controls?.bug ? (
        <BugComposer
          log={controls.bug.readLog()}
          fileBug={controls.bug.file}
          captureStills={controls.bug.captureStills}
          captureReplay={controls.bug.captureReplay}
          onBack={() => setGlobalOpen(false)}
        />
      ) : null}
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

it('loads the scene selected from the real editor chips into the mounted game', async () => {
  mapEditor.real = true;
  const doc = {
    schemaVersion: 1,
    game: 'game',
    scene: 'new-room',
    packAdapter: 'models-3d',
    bounds: { width: 16, height: 16 },
    layers: { objects: { kind: 'objects', order: 0 } },
    objects: {},
    hd2d: {},
  };
  editorApi.getEditorScenes.mockResolvedValueOnce({
    scenes: [{ id: 'new-room', rev: 2, author: 'owner' }],
  });
  let finishRead!: (head: unknown) => void;
  editorApi.getEditorScene.mockReturnValueOnce(new Promise((resolve) => (finishRead = resolve)));
  let finishLoad!: () => void;
  host.controller.loadScene.mockReturnValueOnce(new Promise<void>((resolve) => (finishLoad = resolve)));

  editorApi.getOptionalSaves.mockResolvedValue({ available: true, value: { slots: [] } });
  const view = renderGame('/g/game?mode=edit');
  await readyPlayFrame(undefined, true, [], false, true);
  fireEvent.click(await screen.findByRole('button', { name: 'Scenes' }));
  fireEvent.click(await screen.findByRole('button', { name: 'New room, changed by you, revision 2' }));

  expect(screen.getByRole('button', { name: 'Play' })).toBeDisabled();
  await act(async () => finishRead({ doc, rev: 2, author: 'owner', sprites: {} }));
  await waitFor(() => expect(host.controller.loadScene).toHaveBeenCalledWith({ doc, rev: 2 }));
  expect(editorApi.getEditorScene).toHaveBeenCalledExactlyOnceWith('game', 'new-room', expect.any(AbortSignal));
  expect(screen.getByRole('button', { name: 'Play' })).toBeDisabled();
  await act(async () => finishLoad());
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Play' })));
  expect(screen.getByTestId('location-search')).toHaveTextContent('mode=play');
  expect(host.controller.onSaveWrite).not.toHaveBeenCalled();
  expect(editorApi.getOptionalSaves).not.toHaveBeenCalled();
  expect(host.mountGameFrame).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
  expect(within(screen.getByRole('dialog', { name: 'Paused' })).queryByRole('button', { name: 'Restart' })).toBeNull();

  const playLink = screen.getByTestId('location-search').textContent;
  view.unmount();
  host.mountGameFrame.mockClear();
  renderGame(`/g/game${playLink}`);
  await readyPlayFrame(undefined, true);
  await waitFor(() => expect(host.controller.onSaveWrite).toHaveBeenCalled());
  expect(host.controller.loadScene).toHaveBeenCalledOnce();
});

it('loads ordinary Play in a fresh frame if a scene preview fails', async () => {
  mapEditor.real = true;
  const doc = {
    schemaVersion: 1,
    game: 'game',
    scene: 'unavailable-room',
    packAdapter: 'models-3d',
    bounds: { width: 16, height: 16 },
    layers: {},
    objects: {},
    hd2d: {},
  };
  editorApi.getEditorScene.mockResolvedValueOnce({ doc, rev: 1, author: 'owner', sprites: {} });
  host.controller.loadScene.mockRejectedValueOnce(new Error('scene unavailable'));
  renderGame('/g/game?mode=edit&scene=unavailable-room&rev=1');
  await readyPlayFrame(undefined, false, [], false, true);
  await waitFor(() => expect(host.controller.loadScene).toHaveBeenCalledWith({ doc, rev: 1 }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Play' })).toBeEnabled());
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Play' })));
  const query = new URLSearchParams(screen.getByTestId('location-search').textContent ?? '');
  expect(query.get('mode')).toBe('play');
  expect(query.has('scene')).toBe(false);
  expect(query.has('rev')).toBe(false);
  await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalledTimes(2));
});

async function openScenePlaytest() {
  mapEditor.real = true;
  const head = {
    doc: {
      schemaVersion: 1,
      game: 'game',
      scene: 'saved-room',
      packAdapter: 'models-3d',
      layers: {},
      objects: {},
      hd2d: {},
    },
    rev: 2,
  };
  editorApi.getEditorScene.mockResolvedValue({ ...head, author: 'owner', sprites: {} });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  renderGame('/g/game?mode=edit&scene=saved-room&rev=2', client);
  await readyPlayFrame(undefined, true, [], false, true);
  await waitFor(() => expect(host.controller.loadScene).toHaveBeenCalledWith(head));
  return { client, head };
}

it('pauses a scene playtest in the background without changing the player away save', async () => {
  const awaySave = JSON.stringify({ buildId: 'build', save: { saveSchemaVersion: 1, data: { score: 5 } } });
  sessionStorage.setItem('ogm.away.game', awaySave);
  await openScenePlaytest();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Play' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Play' }));
  host.controller.pause.mockClear();

  try {
    act(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
      expect(host.controller.pause).toHaveBeenCalled();
    });
    expect(await screen.findByRole('dialog', { name: 'Paused' })).toBeVisible();
    expect(sessionStorage.getItem('ogm.away.game')).toBe(awaySave);
  } finally {
    Reflect.deleteProperty(document, 'visibilityState');
  }
});

it.each(['read', 'load'] as const)('retries a failed scene %s by selecting the same saved chip', async (failure) => {
  mapEditor.real = true;
  const head = {
    doc: {
      schemaVersion: 1,
      game: 'game',
      scene: 'saved-room',
      packAdapter: 'models-3d',
      layers: {},
      objects: {},
      hd2d: {},
    },
    rev: 2,
  };
  editorApi.getEditorScenes.mockResolvedValueOnce({ scenes: [{ id: 'saved-room', rev: 2, author: 'owner' }] });
  editorApi.getEditorScene.mockResolvedValue({ ...head, author: 'owner', sprites: {} });
  if (failure === 'read') editorApi.getEditorScene.mockRejectedValueOnce(new Error('scene unavailable'));
  else host.controller.loadScene.mockRejectedValueOnce(new Error('scene unavailable'));

  renderGame('/g/game?mode=edit&scene=saved-room');
  await readyPlayFrame(undefined, false, [], false, true);
  await waitFor(() => expect(editorApi.getEditorScene).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Play' })).toBeEnabled());
  fireEvent.click(await screen.findByRole('button', { name: 'Scenes' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Saved room, changed by you, revision 2' }));

  await waitFor(() => expect(editorApi.getEditorScene).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(host.controller.loadScene).toHaveBeenCalledTimes(failure === 'read' ? 1 : 2));
  expect(host.controller.loadScene).toHaveBeenLastCalledWith(head);
});

it('reloads the same saved head without player saves when a scene playtest frame is replaced', async () => {
  const { client, head } = await openScenePlaytest();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Play' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Play' }));

  editorApi.requestDraftGrant.mockResolvedValue({ grant: 'replacement-grant' });
  await act(async () => {
    await client.invalidateQueries({ queryKey: ['draft-grant', 'game', 'build'] });
  });
  await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalledTimes(2));
  expect(host.mountGameFrame.mock.calls.at(-1)?.[0]?.startupRestore).toBeUndefined();
  await readyPlayFrame(undefined, true, [], false, true);
  await waitFor(() => expect(host.controller.loadScene).toHaveBeenCalledTimes(2));
  expect(host.controller.loadScene).toHaveBeenLastCalledWith(head);
  expect(host.controller.onSaveWrite).not.toHaveBeenCalled();
  expect(screen.getByTestId('location-search')).toHaveTextContent('scene=saved-room');
});

it('leaves a playtest in a fresh frame if the replacement cannot load scenes', async () => {
  editorApi.getOptionalSaves.mockResolvedValue({ available: true, value: { slots: [] } });
  const { client } = await openScenePlaytest();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Play' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Play' }));

  await act(async () =>
    client.setQueriesData({ queryKey: ['draft-grant', 'game', 'build'] }, { grant: 'replacement-grant' }),
  );
  await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalledTimes(2));
  await readyPlayFrame(undefined, true, [], false);

  await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalledTimes(3));
  expect(editorApi.getOptionalSaves).not.toHaveBeenCalled();
  expect(host.controller.onSaveWrite).not.toHaveBeenCalled();
  expect(host.mountGameFrame.mock.calls.at(-1)?.[0]?.startupRestore).toBeTypeOf('function');
  expect(screen.getByTestId('location-search')).not.toHaveTextContent('scene=');
});

it('clears the scene selection when Back returns a scene playtest to the ordinary title', async () => {
  await openScenePlaytest();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Play' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Play' }));
  await act(async () => host.mountGameFrame.mock.calls.at(-1)?.[0]?.onRootRequest?.());

  await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalledTimes(2));
  const query = new URLSearchParams(screen.getByTestId('location-search').textContent ?? '');
  expect(query.get('mode')).toBe('play');
  expect(query.has('scene')).toBe(false);
  expect(query.has('rev')).toBe(false);
  expect(host.mountGameFrame.mock.calls.at(-1)?.[0]?.startupRestore).toBeTypeOf('function');
});

it('recovers to a clean ordinary Play frame when the scene preview bridge fails', async () => {
  let finishLoad!: () => void;
  host.controller.loadScene.mockReturnValueOnce(new Promise<void>((resolve) => (finishLoad = resolve)));
  await openScenePlaytest();
  expect(screen.getByRole('button', { name: 'Play' })).toBeDisabled();
  await act(async () => {
    host.mountGameFrame.mock.calls.at(-1)?.[0]?.onState?.({
      bridgeState: 'error',
      dropped: 0,
      errorCode: 'frame-navigation',
    });
    finishLoad();
  });
  fireEvent.click(screen.getByRole('button', { name: 'Play' }));

  const query = new URLSearchParams(screen.getByTestId('location-search').textContent ?? '');
  expect(query.has('scene')).toBe(false);
  await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalledTimes(2));
  expect(host.mountGameFrame.mock.calls.at(-1)?.[0]?.startupRestore).toBeTypeOf('function');
});

it('keeps Play available when the scene parameter is empty', async () => {
  renderGame('/g/game?mode=edit&scene=');
  await readyPlayFrame(undefined, false, [], false, true);

  expect(screen.getByRole('button', { name: 'Play' })).toBeEnabled();
  expect(editorApi.getEditorScene).not.toHaveBeenCalled();
});

it('keeps Play available when the game design fails to load for a selected scene', async () => {
  editorApi.getDesignSnapshot.mockRejectedValue(new Error('design unavailable'));
  renderGame('/g/game?mode=edit&scene=room');

  await waitFor(() => expect(screen.getByRole('button', { name: 'Play' })).toBeEnabled());
  expect(host.mountGameFrame).not.toHaveBeenCalled();
});

it('restores ordinary Play in a fresh frame if the initial scene read fails', async () => {
  mapEditor.real = true;
  editorApi.getEditorScene.mockRejectedValueOnce(new Error('scene unavailable'));
  renderGame('/g/game?mode=edit&scene=missing-room');
  await readyPlayFrame(undefined, false, [], false, true);
  await waitFor(() => expect(editorApi.getEditorScene).toHaveBeenCalled());
  await waitFor(() => expect(screen.getByRole('button', { name: 'Play' })).toBeEnabled());
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Play' })));

  await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalledTimes(2));
  expect(host.mountGameFrame.mock.calls.at(-1)?.[0]?.startupRestore).toBeTypeOf('function');
  expect(host.controller.loadScene).not.toHaveBeenCalled();
});

it('loads the already-read head when a saved scene replaces its same-ID scenario', async () => {
  mapEditor.real = true;
  const doc = {
    schemaVersion: 1,
    game: 'game',
    scene: 'room',
    packAdapter: 'models-3d',
    layers: {},
    objects: {},
    hd2d: {},
  };
  editorApi.getEditorScenes.mockResolvedValueOnce({ scenes: [{ id: 'room', rev: 2, author: 'owner' }] });
  editorApi.getEditorScene.mockResolvedValueOnce({ doc, rev: 2, author: 'owner', sprites: {} });
  renderGame('/g/game?mode=edit&scene=room&scenario=room');
  await readyPlayFrame(undefined, false, ['select'], false, true);
  fireEvent.click(await screen.findByLabelText('Game editor'));
  fireEvent.click(await screen.findByRole('button', { name: 'select' }));
  expect(host.controller.loadScene).not.toHaveBeenCalled();

  fireEvent.click(await screen.findByRole('button', { name: 'Scenes' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Room, changed by you, revision 2' }));
  await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalledTimes(2));
  await readyPlayFrame(undefined, false, ['select'], false, true);
  await waitFor(() => expect(host.controller.loadScene).toHaveBeenCalledWith({ doc, rev: 2 }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Play' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Play' }));
  expect(screen.getByTestId('location-search')).toHaveTextContent('mode=play');
});

async function readyPlayFrame(
  playMenuButton?: unknown,
  saves = false,
  tools: string[] = [],
  waitForSettings = true,
  sceneLoading = false,
) {
  await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
  act(() => {
    host.mountGameFrame.mock.calls.at(-1)?.[0]?.onState?.({
      bridgeState: 'ready',
      dropped: 0,
      sceneLoading,
      manifest: {
        id: 'cellar',
        sdk: '^1',
        title: 'Goblin Cellar',
        playMenuButton,
        inputs: { actions: {} },
        presentation: { orientation: 'any', minLogical: { w: 320, h: 180 }, fit: 'responsive' },
        view: 'main',
        dimension: '2d',
        capabilities: [],
        palette: { categories: [], items: [] },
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
  editorApi.getGame.mockResolvedValue({ id: 'game', title: 'Goblin Cellar', ownerId: 'owner', canEdit: true });
  editorApi.requestDraftGrant.mockResolvedValue({ grant: 'test-grant' });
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

function mockPublishedBuild() {
  editorApi.getOptionalPublished.mockResolvedValue({
    available: true,
    modified: true,
    value: { gameId: 'game', buildId: 'build', id: 'release' },
  });
}

function mockAchievementWrites() {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({ newlyAwarded: true }));
  vi.stubGlobal('fetch', fetch);
  // Play and telemetry requests can arrive while the frame is mounting or unmounting.
  return () => fetch.mock.calls.filter(([url]) => typeof url === 'string' && url.includes('/achievements/'));
}

describe('GameScreen', () => {
  it('sends play events with the registered branch and release from the authorized player launch', async () => {
    session.capability = 'player';
    const branchId = 'b_01K8Z6Y7X8P9Q0R1S2T3V4W5X7';
    const releaseId = 'release_01K8Z6Y7X8P9Q0R1S2T3V4W5XA';
    editorApi.getOptionalPublished.mockResolvedValue({
      available: true,
      modified: true,
      value: { gameId: 'game', buildId: 'build', id: releaseId },
    });
    editorApi.getBuildDesign.mockResolvedValue({
      rev: 0,
      buildId: 'build',
      branchId,
      doc: { schemaVersion: 1, globals: {}, entities: {} },
    });
    renderGame('/g/game?v=untrusted-alias');
    await readyPlayFrame();
    const fetch = vi.fn().mockResolvedValue(Response.json({ accepted: 3, rejected: 0, reasons: [] }));
    vi.stubGlobal('fetch', fetch);

    act(() => {
      for (const [callback] of host.controller.onEvent.mock.calls) callback('checkpoint', {});
      window.dispatchEvent(new Event('pagehide'));
    });

    const playEvents = fetch.mock.calls.filter(([url]) => url === '/api/v1/games/game/play-events');
    expect(playEvents).toEqual([
      [
        '/api/v1/games/game/play-events',
        expect.objectContaining({ method: 'POST', keepalive: true, credentials: 'include' }),
      ],
    ]);
    const { events } = JSON.parse(playEvents[0]![1].body);
    expect(events).toContainEqual(
      expect.objectContaining({ name: 'marker', marker: 'checkpoint', branchId, releaseId }),
    );
  });

  it('sets the menu report context for the mounted build and clears it on exit', async () => {
    const view = renderGame();
    await waitFor(() => expect(bugContext()).toMatchObject({ gameId: 'game', buildHash: 'build' }));
    view.unmount();
    expect(bugContext()).toEqual({});
  });
  it('lets QA load the owner draft while keeping edit mode unavailable', async () => {
    session.userId = 'qa';
    session.platformRole = 'qa';
    editorApi.getGame.mockResolvedValue({ id: 'game', title: 'Goblin Cellar', ownerId: 'owner', canEdit: false });
    const { container } = renderGame('/g/game?mode=edit');
    await waitFor(() => expect(editorApi.getDesignSnapshot).toHaveBeenCalledWith('game', 'main'));
    await waitFor(() => expect(editorApi.requestSceneGrant).toHaveBeenCalledWith('game', 'build'));
    await waitFor(() =>
      expect(host.mountGameFrame).toHaveBeenCalledWith(expect.objectContaining({ sceneGrant: 'scene-grant' })),
    );
    await waitFor(() => expect(recordPlay).toHaveBeenCalledWith('game', expect.any(AbortSignal), expect.any(String)));
    expect(container.querySelector('.edit-workspace-chat')).toBeNull();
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
    const recordPlay = vi.spyOn(playRecording, 'recordPlay');
    renderGame('/g/game/versions');
    await screen.findByText('Versions');
    await waitFor(() => expect(editorApi.getGame).toHaveBeenCalled());
    expect(recordPlay).not.toHaveBeenCalled();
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
      value: { gameId: 'game', buildId: 'published', id: 'release' },
    });
    editorApi.getBuildDesign.mockResolvedValue({
      rev: 0,
      buildId: 'published',
      doc: { schemaVersion: 1, globals: {}, entities: {} },
    });
    let finishSceneGrant!: (value: { grant: string }) => void;
    editorApi.requestSceneGrant.mockReturnValueOnce(new Promise((resolve) => (finishSceneGrant = resolve)));
    renderGame('/g/game?build=draft');
    await waitFor(() => expect(editorApi.getBuildDesign).toHaveBeenCalledWith('game', 'published'));
    await waitFor(() => expect(editorApi.requestSceneGrant).toHaveBeenCalledWith('game', 'published'));
    expect(host.mountGameFrame).not.toHaveBeenCalled();
    await act(async () => finishSceneGrant({ grant: 'scene-grant' }));
    await waitFor(() =>
      expect(host.mountGameFrame).toHaveBeenCalledWith(
        expect.objectContaining({ buildId: 'published', sceneGrant: 'scene-grant' }),
      ),
    );
    expect(editorApi.getOptionalPublished).toHaveBeenCalledTimes(1);
    expect(editorApi.getBuildDesign).not.toHaveBeenCalledWith('game', 'draft');
    expect(editorApi.getDesignSnapshot).not.toHaveBeenCalled();
    expect(editorApi.requestDraftGrant).not.toHaveBeenCalled();
  });

  it('refreshes the published build when scene access races a release', async () => {
    session.capability = 'player';
    editorApi.getGame.mockResolvedValue({ id: 'game', title: 'Game', ownerId: 'other', visibility: 'listed' });
    editorApi.getOptionalPublished
      .mockResolvedValueOnce({ available: true, modified: true, value: { buildId: 'old' } })
      .mockResolvedValue({ available: true, modified: true, value: { buildId: 'new' } });
    editorApi.getBuildDesign.mockImplementation(async (_game: string, buildId: string) => ({
      rev: 0,
      buildId,
      doc: { schemaVersion: 1, globals: {}, entities: {} },
    }));
    editorApi.requestSceneGrant.mockRejectedValueOnce(new ApiError(404, {})).mockResolvedValue({ grant: 'new-grant' });
    renderGame('/g/game');
    await waitFor(() => expect(editorApi.requestSceneGrant).toHaveBeenCalledWith('game', 'old'));
    await waitFor(() =>
      expect(host.mountGameFrame).toHaveBeenCalledWith(
        expect.objectContaining({ buildId: 'new', sceneGrant: 'new-grant' }),
      ),
    );
    expect(host.mountGameFrame).not.toHaveBeenCalledWith(expect.objectContaining({ buildId: 'old' }));
  });

  it('does not replace a newer design with a late scene-grant refresh', async () => {
    session.capability = 'player';
    editorApi.getGame.mockResolvedValue({ id: 'game', title: 'Game', ownerId: 'other', visibility: 'listed' });
    let finishRefresh!: (value: { available: true; modified: true; value: { buildId: string } }) => void;
    editorApi.getOptionalPublished
      .mockResolvedValueOnce({ available: true, modified: true, value: { buildId: 'old' } })
      .mockImplementationOnce(() => new Promise((resolve) => (finishRefresh = resolve)));
    editorApi.getBuildDesign.mockImplementation(async (_game: string, buildId: string) => ({
      rev: 0,
      buildId,
      doc: { schemaVersion: 1, globals: {}, entities: {} },
    }));
    editorApi.requestSceneGrant.mockImplementation(async (_game: string, buildId: string) => {
      if (buildId === 'old') throw new ApiError(404, {});
      return { grant: 'new-grant' };
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderGame('/g/game', client);
    await waitFor(() => expect(editorApi.getOptionalPublished).toHaveBeenCalledTimes(2));
    const key = client.getQueriesData({ queryKey: ['design', 'game'] })[0]![0];
    act(() => {
      client.setQueryData(key, {
        snapshot: { rev: 0, buildId: 'new', doc: { schemaVersion: 1, globals: {}, entities: {} } },
        release: { available: true, modified: true, value: { buildId: 'new' } },
      });
    });
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalledWith(expect.objectContaining({ buildId: 'new' })));
    await act(async () => finishRefresh({ available: true, modified: true, value: { buildId: 'stale' } }));
    await waitFor(() => expect(editorApi.getBuildDesign).toHaveBeenCalledWith('game', 'stale'));
    expect(client.getQueryData<{ snapshot: { buildId: string } }>(key)?.snapshot.buildId).toBe('new');
  });

  it('keeps a newer design revision of the same build when scene-grant recovery finishes late', async () => {
    session.capability = 'player';
    editorApi.getGame.mockResolvedValue({ id: 'game', title: 'Game', ownerId: 'other', visibility: 'listed' });
    let finishRefresh!: (value: { available: true; modified: true; value: { buildId: string } }) => void;
    editorApi.getOptionalPublished
      .mockResolvedValueOnce({ available: true, modified: true, value: { buildId: 'old' } })
      .mockImplementationOnce(() => new Promise((resolve) => (finishRefresh = resolve)));
    editorApi.getBuildDesign.mockResolvedValue({
      rev: 1,
      buildId: 'old',
      doc: { schemaVersion: 1, globals: {}, entities: {} },
    });
    editorApi.requestSceneGrant.mockRejectedValueOnce(new ApiError(404, {}));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderGame('/g/game', client);
    await waitFor(() => expect(editorApi.getOptionalPublished).toHaveBeenCalledTimes(2));
    const key = client.getQueriesData({ queryKey: ['design', 'game'] })[0]![0];
    act(() => {
      client.setQueryData(key, {
        snapshot: { rev: 2, buildId: 'old', doc: { schemaVersion: 1, globals: {}, entities: {} } },
        release: { available: true, modified: true, value: { buildId: 'old' } },
      });
    });
    await act(async () => finishRefresh({ available: true, modified: true, value: { buildId: 'old' } }));
    await waitFor(() => expect(editorApi.getBuildDesign).toHaveBeenCalledTimes(2));
    expect(client.getQueryData<{ snapshot: { rev: number } }>(key)?.snapshot.rev).toBe(2);
  });

  it('still starts a published game when optional scene access is unavailable', async () => {
    session.capability = 'player';
    editorApi.getGame.mockResolvedValue({ id: 'game', title: 'Game', ownerId: 'other', visibility: 'listed' });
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
    editorApi.requestSceneGrant.mockRejectedValue(new Error('unavailable'));
    renderGame('/g/game');
    await waitFor(() =>
      expect(host.mountGameFrame).toHaveBeenCalledWith(expect.objectContaining({ buildId: 'published' })),
    );
    expect(host.mountGameFrame.mock.calls.at(-1)![0]).not.toHaveProperty('sceneGrant');
  });

  it('starts a cached published game when the scene grant is requested offline', async () => {
    session.capability = 'player';
    editorApi.getGame.mockResolvedValue({ id: 'game', title: 'Game', ownerId: 'other', visibility: 'listed' });
    mockPublishedBuild();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const first = renderGame('/g/game', client);
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
    first.unmount();
    client.removeQueries({ queryKey: ['scene-grant', 'game'] });
    host.mountGameFrame.mockClear();
    editorApi.requestSceneGrant.mockRejectedValue(new Error('offline'));
    onlineManager.setOnline(false);
    const second = renderGame('/g/game', client);
    try {
      await waitFor(() =>
        expect(host.mountGameFrame).toHaveBeenCalledWith(expect.objectContaining({ buildId: 'build' })),
      );
      expect(editorApi.requestSceneGrant).toHaveBeenCalledTimes(2);
    } finally {
      second.unmount();
      onlineManager.setOnline(true);
    }
  });

  it('ignores a late release refresh after the scene-access deadline', async () => {
    session.capability = 'player';
    editorApi.getGame.mockResolvedValue({ id: 'game', title: 'Game', ownerId: 'other', visibility: 'listed' });
    let finishRefresh!: (value: { available: true; modified: true; value: { buildId: string } }) => void;
    editorApi.getOptionalPublished
      .mockResolvedValueOnce({ available: true, modified: true, value: { buildId: 'old' } })
      .mockImplementationOnce(() => new Promise((resolve) => (finishRefresh = resolve)));
    editorApi.getBuildDesign.mockImplementation(async (_game: string, buildId: string) => ({
      rev: 0,
      buildId,
      doc: { schemaVersion: 1, globals: {}, entities: {} },
    }));
    editorApi.requestSceneGrant.mockRejectedValueOnce(new ApiError(404, {}));
    renderGame('/g/game');
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalledWith(expect.objectContaining({ buildId: 'old' })), {
      timeout: 5_000,
    });
    const mounts = host.mountGameFrame.mock.calls.length;
    await act(async () => finishRefresh({ available: true, modified: true, value: { buildId: 'new' } }));
    expect(host.mountGameFrame).toHaveBeenCalledTimes(mounts);
    expect(host.controller.dispose).not.toHaveBeenCalled();
  }, 10_000);

  it('opens the same published build for the creator as for their room guests', async () => {
    editorApi.getOptionalPublished.mockResolvedValue({
      available: true,
      modified: true,
      value: { buildId: 'release' },
    });
    editorApi.getBuildDesign.mockResolvedValue({
      rev: 0,
      buildId: 'release',
      doc: { schemaVersion: 1, globals: {}, entities: {} },
    });
    renderGame('/g/game?mode=play');

    await waitFor(() =>
      expect(host.mountGameFrame).toHaveBeenCalledWith(
        expect.objectContaining({ buildId: 'release', build: 'published', mode: 'play' }),
      ),
    );
    expect(editorApi.getDesignSnapshot).not.toHaveBeenCalled();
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
      value: { gameId: 'game', buildId: 'published', id: 'release' },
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
    expect(screen.getByRole('button', { name: 'Play' })).toBeVisible();
  });

  it('does not poll the edit access query while a logo is pending', async () => {
    editorApi.getGame
      .mockResolvedValueOnce({ id: 'game', title: 'Goblin Cellar', canEdit: true, logoStatus: 'pending' })
      .mockRejectedValueOnce(new Error('offline'));
    vi.useFakeTimers();
    const view = renderGame('/g/game?mode=edit');
    try {
      await act(async () => vi.advanceTimersByTimeAsync(10));
      expect(view.container.querySelector('.game-screen.is-editing')).toBeVisible();

      await act(async () => vi.advanceTimersByTimeAsync(5000));
      expect(editorApi.getGame).toHaveBeenCalledTimes(1);
      expect(view.container.querySelector('.game-screen.is-editing')).toBeVisible();
    } finally {
      view.unmount();
      vi.useRealTimers();
    }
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
  it('dismisses the Play bug report when going back to Releases', async () => {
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
          children: [{ path: 'releases', element: <h1>Releases</h1> }],
        },
      ],
      { initialEntries: ['/g/game/releases', '/g/game'] },
    );
    render(
      <QueryClientProvider client={client}>
        <App router={router} />
      </QueryClientProvider>,
    );
    await readyPlayFrame();
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.click(screen.getByRole('button', { name: 'Report a bug' }));
    expect(screen.getByRole('dialog', { name: 'Report a bug' })).toBeVisible();

    await act(async () => router.navigate(-1));

    expect(screen.getByRole('heading', { name: 'Releases' })).toBeVisible();
    expect(screen.queryByRole('dialog', { name: 'Report a bug' })).not.toBeInTheDocument();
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

  it('keeps the running build version on the report when a new release is available', async () => {
    editorApi.getGame.mockResolvedValue({ id: 'game', title: 'Goblin Cellar', ownerId: 'another-player' });
    editorApi.getOptionalPublished.mockResolvedValue({
      available: true,
      modified: true,
      value: { gameId: 'game', buildId: 'build', id: 'release-v1', version: 'v1' },
    });
    renderGame();
    await readyPlayFrame();
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.click(screen.getByRole('button', { name: 'Report a bug' }));
    expect(screen.getByText('Goblin Cellar · v1')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }));

    editorApi.getOptionalPublished.mockResolvedValue({
      available: true,
      modified: true,
      value: { gameId: 'game', buildId: 'new-build', id: 'release-v2', version: 'v2' },
    });
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    fireEvent(document, new Event('visibilitychange'));
    expect(await screen.findByRole('button', { name: 'Update available' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.click(screen.getByRole('button', { name: 'Report a bug' }));

    expect(screen.getByText('Goblin Cellar · v1')).toBeVisible();
  });

  it('counts faults reported by the current Play frame', async () => {
    mockPublishedBuild();
    renderGame();
    await readyPlayFrame();
    act(() => {
      host.mountGameFrame.mock.calls.at(-1)?.[0]?.onFault?.({ kind: 'error', message: 'The door is stuck' });
    });
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.click(screen.getByRole('button', { name: 'Report a bug' }));

    expect(screen.getByText('1 error')).toBeVisible();
  });

  it.each(['include', 'exclude'])('can %s a screenshot from a legacy Play build', async (selection) => {
    mockPublishedBuild();
    const image = 'data:image/webp;base64,UklGRg==';
    const captureStill = vi.fn().mockResolvedValue(undefined);
    const captureReport = vi.fn().mockResolvedValue(image);
    Object.assign(host.controller, { captureStill, captureReport });
    const reportRequests: Record<string, unknown>[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        if (url !== '/api/v1/reports') return Response.json({});
        const report = JSON.parse(String(init.body)) as { captures?: unknown[] };
        reportRequests.push(report);
        return Response.json({ reportId: 'r1', capturesStored: report.captures?.length }, { status: 201 });
      }),
    );
    editorApi.getGame.mockResolvedValue({ id: 'game', title: 'Goblin Cellar', ownerId: 'another-player' });

    try {
      renderGame();
      await readyPlayFrame();
      fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
      fireEvent.click(screen.getByRole('button', { name: 'Report a bug' }));
      const screenshot = await screen.findByRole('button', { name: 'Screenshot now', pressed: true });
      if (selection === 'exclude') fireEvent.click(screenshot);
      fireEvent.change(screen.getByRole('textbox', { name: 'Describe the issue' }), {
        target: { value: 'The door is stuck' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));

      expect(await screen.findByRole('button', { name: 'Close' })).toBeVisible();
      expect(captureReport).toHaveBeenCalledOnce();
      expect(reportRequests).toHaveLength(1);
      expect(reportRequests[0]).not.toHaveProperty('screenshot');
      if (selection === 'include') expect(reportRequests[0]?.captures).toEqual([{ label: 'Now', image }]);
      else expect(reportRequests[0]).not.toHaveProperty('captures');
    } finally {
      Reflect.deleteProperty(host.controller, 'captureStill');
      Reflect.deleteProperty(host.controller, 'captureReport');
    }
  });

  it('keeps a Play report available for retry when every screenshot was excluded and delivery fails', async () => {
    mockPublishedBuild();
    const reportRequests: RequestInit[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        if (url !== '/api/v1/reports') return new Response('{}');
        reportRequests.push(init);
        return reportRequests.length === 1
          ? new Response('', { status: 503 })
          : Response.json({ reportId: 'r1' }, { status: 201 });
      }),
    );
    const still = { image: 'data:image/webp;base64,UklGRg==' };
    Object.assign(host.controller, { captureStill: vi.fn().mockResolvedValue(still) });
    editorApi.getGame.mockResolvedValue({ id: 'game', title: 'Goblin Cellar', ownerId: 'another-player' });

    try {
      renderGame();
      await readyPlayFrame();
      fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
      fireEvent.click(screen.getByRole('button', { name: 'Report a bug' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Screenshot now', pressed: true }));
      fireEvent.click(screen.getByRole('button', { name: 'Screenshot 5 seconds ago', pressed: true }));
      fireEvent.change(screen.getByRole('textbox', { name: 'Describe the issue' }), {
        target: { value: 'The door is stuck' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));

      fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
      expect(await screen.findByRole('button', { name: 'Close' })).toBeVisible();
      expect(reportRequests).toHaveLength(2);
      expect(reportRequests[1]?.body).toBe(reportRequests[0]?.body);
      expect(JSON.parse(String(reportRequests[0]?.body))).not.toHaveProperty('captures');
      expect(localStorage.getItem('ogm.reports.queue')).toBeNull();
    } finally {
      Reflect.deleteProperty(host.controller, 'captureStill');
      localStorage.removeItem('ogm.reports.queue');
    }
  });

  it.each([
    { swap: 'a newer build', nextBuild: 'new-build' },
    { swap: 'another frame on the same build', nextBuild: 'build' },
  ])('keeps the bug report tied to the captured frame if play moves to $swap', async ({ nextBuild }) => {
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
    const captureReport = vi.fn(async () => 'data:image/webp;base64,UklGRg==');
    Object.assign(host.controller, {
      captureSave,
      captureReport,
      captureDesign: () => ({ rev: 4, buildId: 'build', doc: { schemaVersion: 1, globals: {}, entities: {} } }),
    });
    let finishSnapshot!: (snapshot: { id: string; gameId: string; buildId: string }) => void;
    editorApi.createPlaySnapshot.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishSnapshot = resolve;
        }),
    );
    editorApi.getGame.mockResolvedValue({ id: 'game', title: 'Goblin Cellar', ownerId: 'another-player' });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    try {
      renderGame('/g/game', client);
      await readyPlayFrame();
      fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
      fireEvent.click(screen.getByRole('button', { name: 'Report a bug' }));
      fireEvent.change(screen.getByRole('textbox', { name: 'Describe the issue' }), {
        target: { value: 'The door is stuck' },
      });
      await waitFor(() => expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled());
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));

      await waitFor(() =>
        expect(editorApi.createPlaySnapshot).toHaveBeenCalledWith(
          'game',
          expect.objectContaining({ buildId: 'build', name: 'Bug: The door is stuck', save }),
        ),
      );
      const mounts = host.mountGameFrame.mock.calls.length;
      const replacement = { ...host.controller, dispose: vi.fn() };
      host.mountGameFrame.mockReturnValueOnce(replacement);
      editorApi.getOptionalPublished.mockResolvedValue({
        available: true,
        modified: true,
        value: { buildId: nextBuild },
      });
      editorApi.getBuildDesign.mockResolvedValue({
        rev: 1,
        buildId: nextBuild,
        doc: { schemaVersion: 1, globals: {}, entities: {} },
      });
      await act(async () => {
        await client.invalidateQueries({ queryKey: ['design', 'game'] });
      });
      await waitFor(() => {
        expect(host.mountGameFrame).toHaveBeenCalledTimes(mounts + 1);
        expect(host.mountGameFrame.mock.results.at(-1)?.value).toBe(replacement);
        expect(bugContext()).toMatchObject({ gameId: 'game', buildHash: nextBuild });
      });
      await act(async () => finishSnapshot({ id: 'snap_1', gameId: 'game', buildId: 'build' }));

      await waitFor(() => expect(fetchSpy).toHaveBeenCalledWith('/api/v1/reports', expect.anything()));
      const request = (fetchSpy.mock.calls as unknown as [string, RequestInit][]).find(
        ([url]) => url === '/api/v1/reports',
      )?.[1];
      const body = JSON.parse(String(request?.body));
      expect(body).toMatchObject({ gameId: 'game', buildHash: 'build' });
      expect(body.text).toContain(`Snapshot: ${window.location.origin}/g/game?build=build&snapshot=snap_1`);
      expect(body).not.toHaveProperty('screenshot');
      expect(captureReport).toHaveBeenCalledTimes(1);
    } finally {
      Reflect.deleteProperty(host.controller, 'captureSave');
      Reflect.deleteProperty(host.controller, 'captureReport');
      Reflect.deleteProperty(host.controller, 'captureDesign');
      vi.unstubAllGlobals();
    }
  });

  it('retries an owner report and repair with the original snapshot link', async () => {
    mockPublishedBuild();
    const reportBodies: unknown[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        if (url !== '/api/v1/reports') return Response.json({});
        reportBodies.push(JSON.parse(String(init.body)));
        return Response.json({ reportId: 'r1', capturesStored: 2 }, { status: 201 });
      }),
    );
    const still = { image: 'data:image/webp;base64,UklGRg==' };
    const captureSave = vi.fn().mockResolvedValue({ saveSchemaVersion: 2, data: { room: 4 } });
    const captureDesign = () => ({ rev: 4, buildId: 'build', doc: { schemaVersion: 1, globals: {}, entities: {} } });
    Object.assign(host.controller, { captureStill: vi.fn().mockResolvedValue(still), captureSave, captureDesign });
    editorApi.createPlaySnapshot.mockImplementation(async () => ({
      id: `snap_${editorApi.createPlaySnapshot.mock.calls.length}`,
      gameId: 'game',
      buildId: 'build',
    }));
    fallbackAdmission.admitJob.mockRejectedValueOnce(new TypeError('Lost the repair response'));

    try {
      renderGame();
      await readyPlayFrame();
      fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
      fireEvent.click(screen.getByRole('button', { name: 'Report a bug' }));
      await screen.findByRole('button', { name: 'Screenshot now', pressed: true });
      fireEvent.change(screen.getByRole('textbox', { name: 'Describe the issue' }), {
        target: { value: 'The door is stuck' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
      expect(await screen.findByRole('button', { name: 'Keep talking to the agent' })).toBeVisible();

      expect(reportBodies).toHaveLength(2);
      expect(reportBodies[0]).toMatchObject({ text: expect.stringContaining('snapshot=snap_1') });
      expect(reportBodies[1]).toEqual(reportBodies[0]);
      expect(fallbackAdmission.admitJob).toHaveBeenCalledTimes(2);
      expect(fallbackAdmission.admitJob.mock.calls[1]).toEqual(fallbackAdmission.admitJob.mock.calls[0]);
      expect(editorApi.createPlaySnapshot).toHaveBeenCalledOnce();
    } finally {
      Reflect.deleteProperty(host.controller, 'captureStill');
      Reflect.deleteProperty(host.controller, 'captureSave');
      editorApi.createPlaySnapshot.mockReset();
    }
  });

  it.each(['capture', 'upload'])('cancels a Play bug report during snapshot %s', async (phase) => {
    mockPublishedBuild();
    const fetchSpy = vi.fn(async () => Response.json({ reportId: 'r1' }, { status: 201 }));
    vi.stubGlobal('fetch', fetchSpy);
    let finishSnapshot!: () => void;
    const pending = new Promise<void>((resolve) => {
      finishSnapshot = resolve;
    });
    const captureSave = vi.fn(async () => {
      if (phase === 'capture') await pending;
      return { saveSchemaVersion: 2, data: { room: 4 } };
    });
    const captureDesign = () => ({ rev: 4, buildId: 'build', doc: { schemaVersion: 1, globals: {}, entities: {} } });
    Object.assign(host.controller, { captureSave, captureDesign });
    editorApi.createPlaySnapshot.mockImplementation(async () => {
      if (phase === 'upload') await pending;
      return { id: 'snap_1', gameId: 'game', buildId: 'build' };
    });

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
      const start = phase === 'capture' ? captureSave : editorApi.createPlaySnapshot;
      await waitFor(() => expect(start).toHaveBeenCalledOnce());

      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(screen.getByRole('dialog', { name: 'Paused' })).toBeVisible();
      await act(async () => finishSnapshot());

      expect(fetchSpy).not.toHaveBeenCalledWith('/api/v1/reports', expect.anything());
      expect(fallbackAdmission.admitJob).not.toHaveBeenCalled();
      if (phase === 'capture') expect(editorApi.createPlaySnapshot).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(host.controller, 'captureSave');
      editorApi.createPlaySnapshot.mockReset();
    }
  });

  it.each(['/api/v1/reports', '/api/v1/reports/r1/bundle'])(
    'does not start a repair if the Play report was dismissed while %s was pending',
    async (pendingUrl) => {
      mockPublishedBuild();
      let finishReport!: (response: Response) => void;
      const report = new Promise<Response>((resolve) => {
        finishReport = resolve;
      });
      const delivered = () => Response.json({ reportId: 'r1' }, { status: 201 });
      const fetchSpy = vi.fn(async (url: string) => (url === pendingUrl ? report : delivered()));
      vi.stubGlobal('fetch', fetchSpy);
      host.controller.captureReplay.mockResolvedValueOnce({
        version: 1,
        meta: {
          game: 'game',
          buildId: 'build',
          seed: 11,
          mode: 'play',
          device: { w: 390, h: 844, dpr: 2 },
          replayable: true,
        },
        inputs: [],
        keyframes: [],
        events: [],
      });

      renderGame();
      await readyPlayFrame();
      fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
      fireEvent.click(screen.getByRole('button', { name: 'Report a bug' }));
      fireEvent.change(screen.getByRole('textbox', { name: 'Describe the issue' }), {
        target: { value: 'The door is stuck' },
      });
      await waitFor(() => expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled());
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));
      await waitFor(() => expect(fetchSpy).toHaveBeenCalledWith(pendingUrl, expect.anything()));

      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(screen.getByRole('dialog', { name: 'Paused' })).toBeVisible();
      await act(async () => finishReport(delivered()));

      if (pendingUrl === '/api/v1/reports') {
        expect(fetchSpy).not.toHaveBeenCalledWith('/api/v1/reports/r1/bundle', expect.anything());
      }
      expect(fallbackAdmission.admitJob).not.toHaveBeenCalled();
    },
  );

  it('reports the observed build when the game changes before submitting a bug', async () => {
    mockPublishedBuild();
    editorApi.getGame.mockResolvedValue({ id: 'game', title: 'Goblin Cellar', ownerId: 'another-player' });
    const image = 'data:image/webp;base64,UklGRg==';
    const fetchSpy = vi.fn<typeof fetch>(async () => Response.json({ reportId: 'r1', capturesStored: 3 }));
    vi.stubGlobal('fetch', fetchSpy);
    Object.assign(host.controller, { captureStill: vi.fn(async () => ({ image })) });
    const newDesign = { rev: 5, buildId: 'new-build', doc: { schemaVersion: 1, globals: {}, entities: {} } };
    const replacement = {
      ...host.controller,
      captureSave: vi.fn(async () => ({ saveSchemaVersion: 1, data: {} })),
      captureDesign: () => newDesign,
    };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    try {
      renderGame('/g/game', client, { showBugComposer: true });
      await waitFor(() => expect(bugContext()).toMatchObject({ buildHash: 'build' }));
      fireEvent.click(screen.getByRole('button', { name: 'Global menu' }));
      await screen.findByRole('img', { name: 'Game screenshot Now' });
      fireEvent.change(screen.getByRole('textbox', { name: 'Describe the issue' }), {
        target: { value: 'The door is stuck' },
      });

      host.mountGameFrame.mockReturnValueOnce(replacement);
      editorApi.getBuildDesign.mockResolvedValue(newDesign);
      editorApi.getOptionalPublished.mockResolvedValue({
        available: true,
        modified: true,
        value: { buildId: 'new-build' },
      });
      await act(async () => {
        await client.invalidateQueries({ queryKey: ['design', 'game'] });
      });
      await waitFor(() => expect(bugContext()).toMatchObject({ buildHash: 'new-build' }));
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));
      await waitFor(() => expect(fetchSpy).toHaveBeenCalledWith('/api/v1/reports', expect.anything()));

      const report = fetchSpy.mock.calls.find(([url]) => url === '/api/v1/reports')?.[1];
      const body = JSON.parse(String(report?.body));
      expect(body).toMatchObject({ buildHash: 'build', captures: expect.arrayContaining([{ label: 'Now', image }]) });
      expect(body.text).toContain('\nbuild build\n');
      expect(replacement.captureSave).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(host.controller, 'captureStill');
    }
  });

  it.each([
    { original: 'main', next: 'side' },
    { original: 'side', next: 'main' },
  ])(
    'uses the original repair eligibility when the bug sheet moves from $original to $next before sending',
    async ({ original, next }) => {
      const fetchSpy = vi.fn<typeof fetch>(async () => Response.json({ reportId: 'r1' }, { status: 201 }));
      vi.stubGlobal('fetch', fetchSpy);
      editorApi.getDesignSnapshot.mockImplementation(async (_gameId: string, version: string) => ({
        rev: 4,
        buildId: `${version}-build`,
        doc: { schemaVersion: 1, globals: {}, entities: {} },
      }));
      renderGame(`/g/game?v=${original}`, undefined, { showBugComposer: true });
      await readyPlayFrame();
      await waitFor(() => expect(bugContext()).toMatchObject({ buildHash: `${original}-build` }));
      fireEvent.click(screen.getByRole('button', { name: 'Global menu' }));
      fireEvent.change(screen.getByRole('textbox', { name: 'Describe the issue' }), {
        target: { value: 'The door is stuck' },
      });
      await waitFor(() => expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled());

      fireEvent.click(screen.getByRole('button', { name: `Open ${next} version` }));
      await waitFor(() => expect(bugContext()).toMatchObject({ buildHash: `${next}-build` }));
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));
      await screen.findByRole('button', { name: 'Close' });

      const report = fetchSpy.mock.calls.find(([url]) => url === '/api/v1/reports')?.[1];
      expect(JSON.parse(String(report?.body))).toMatchObject({ buildHash: `${original}-build` });
      expect(fallbackAdmission.admitJob.mock.calls.map(([request]) => request.branchId)).toEqual(
        original === 'main' ? ['main'] : [],
      );
    },
  );

  it('retries the original bug snapshot and job after navigating to another version', async () => {
    const fetchSpy = vi.fn<typeof fetch>(async () =>
      Response.json({ reportId: 'r1', signature: 's', route: 'platform' }, { status: 201 }),
    );
    vi.stubGlobal('fetch', fetchSpy);
    Object.assign(host.controller, {
      captureSave: vi.fn(async () => ({ saveSchemaVersion: 2, data: { room: 4 } })),
      captureDesign: () => ({ rev: 4, buildId: 'build', doc: { schemaVersion: 1, globals: {}, entities: {} } }),
    });
    editorApi.createPlaySnapshot
      .mockResolvedValueOnce({ id: 'snap_first', gameId: 'game', buildId: 'build' })
      .mockResolvedValue({ id: 'snap_second', gameId: 'game', buildId: 'build' });
    fallbackAdmission.admitJob.mockRejectedValueOnce(new Error('job response lost'));

    try {
      renderGame('/g/game', undefined, { showBugComposer: true });
      await readyPlayFrame();
      fireEvent.click(screen.getByRole('button', { name: 'Global menu' }));
      fireEvent.change(screen.getByRole('textbox', { name: 'Describe the issue' }), {
        target: { value: 'The door is stuck' },
      });
      await waitFor(() => expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled());
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));
      await screen.findByRole('button', { name: 'Retry' });
      fireEvent.click(screen.getByRole('button', { name: 'Open side version' }));
      await waitFor(() => expect(screen.getByTestId('location-search')).toHaveTextContent('v=side'));
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
      await screen.findByRole('button', { name: 'Keep talking to the agent' });

      const reports = fetchSpy.mock.calls
        .filter(([url]) => url === '/api/v1/reports')
        .map(([, request]) => JSON.parse(String(request?.body)));
      expect(editorApi.createPlaySnapshot).toHaveBeenCalledTimes(1);
      expect(reports).toHaveLength(2);
      expect(reports[1]).toEqual(reports[0]);
      const [first, retry] = fallbackAdmission.admitJob.mock.calls;
      expect(first?.[0].plan.summary).toContain('snapshot=snap_first');
      expect(retry).toEqual(first);
    } finally {
      Reflect.deleteProperty(host.controller, 'captureSave');
      Reflect.deleteProperty(host.controller, 'captureDesign');
    }
  });

  it('files room bugs without a snapshot link that would open in solo play', async () => {
    roomOverride.enabled = true;
    const fetchSpy = vi.fn<typeof fetch>(async () => Response.json({ reportId: 'r1' }, { status: 201 }));
    vi.stubGlobal('fetch', fetchSpy);
    const captureSave = vi.fn(async () => ({ saveSchemaVersion: 1, data: { room: 4 } }));
    Object.assign(host.controller, {
      captureSave,
      captureDesign: () => ({ rev: 4, buildId: 'build', doc: { schemaVersion: 1, globals: {}, entities: {} } }),
    });
    editorApi.createPlaySnapshot.mockResolvedValue({ id: 'snap_room', gameId: 'game', buildId: 'build' });

    try {
      renderGame('/g/game?room=room-1', undefined, { showBugComposer: true });
      await readyPlayFrame();
      fireEvent.click(screen.getByRole('button', { name: 'Global menu' }));
      fireEvent.change(screen.getByRole('textbox', { name: 'Describe the issue' }), {
        target: { value: 'The room door is stuck' },
      });
      await waitFor(() => expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled());
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));

      await waitFor(() => expect(fetchSpy).toHaveBeenCalledWith('/api/v1/reports', expect.anything()));
      const report = fetchSpy.mock.calls.find(([url]) => url === '/api/v1/reports')?.[1];
      expect(JSON.parse(String(report?.body)).text).toContain('The room door is stuck');
      expect(captureSave).not.toHaveBeenCalled();
      expect(editorApi.createPlaySnapshot).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(host.controller, 'captureSave');
      Reflect.deleteProperty(host.controller, 'captureDesign');
    }
  });

  it('shares a link to this moment from the menu', async () => {
    mockPublishedBuild();
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { ...navigator, share: undefined, clipboard: { writeText } });
    const save = { saveSchemaVersion: 2, data: { room: 4 } };
    const editorDesign = {
      rev: 7,
      buildId: 'build',
      doc: { schemaVersion: 1, globals: { gravity: 77 }, entities: {} },
    };
    editorApi.getDesignSnapshot.mockResolvedValue({ ...editorDesign, snapshotPermit: 'permit' });
    Object.assign(host.controller, { captureSave: vi.fn(async () => save), captureDesign: () => editorDesign });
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
        expect.objectContaining({
          buildId: 'build',
          name: expect.stringMatching(/^Goblin Cellar · /u),
          save,
          editorDesign,
          snapshotPermit: 'permit',
        }),
      );
    } finally {
      Reflect.deleteProperty(host.controller, 'captureSave');
      Reflect.deleteProperty(host.controller, 'captureDesign');
      vi.unstubAllGlobals();
    }
  });

  it('opens a snapshot link with its payload and keeps the player saves out of it', async () => {
    const save = { saveSchemaVersion: 1, data: { room: 4 } };
    editorApi.getPlaySnapshot.mockResolvedValue({ id: 'snap_3', buildId: 'build', save });
    renderGame('/g/game?mode=play&build=build&snapshot=snap_3');
    await readyPlayFrame(undefined, true);
    const options = host.mountGameFrame.mock.calls.at(-1)?.[0] as unknown as {
      startupRestore?: (manifest: unknown) => Promise<unknown>;
      onStartupRestored?: () => void;
    };
    await act(async () => {
      await expect(options.startupRestore?.({ saves: true })).resolves.toEqual(save);
    });
    expect(editorApi.getPlaySnapshot).toHaveBeenCalledWith('game', 'snap_3');
    act(() => host.mountGameFrame.mock.calls.at(-1)?.[0]?.onSaveWrite?.({ saveSchemaVersion: 1, data: {} }));
    expect(host.controller.onSaveWrite).not.toHaveBeenCalled();
    expect(editorApi.getOptionalSaves).not.toHaveBeenCalled();
    expect(editorApi.putSave).not.toHaveBeenCalled();
    expect(window.__ogmSnapshot).toBeUndefined();
    act(() => options.onStartupRestored?.());
    await waitFor(() => expect(window.__ogmSnapshot).toEqual({ id: 'snap_3', state: 'restored' }));
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Paused' })).getByRole('button', { name: 'Restart' }));
    await waitFor(() => expect(window.__ogmSnapshot).toBeUndefined());
  });

  it('opens a threaded snapshot after isolation reload without access to the current branch', async () => {
    const entry = '/g/game?build=threaded-build&snapshot=snap_3';
    const oldUrl = window.location.href;
    const oldState = window.history.state;
    const save = { saveSchemaVersion: 1, data: { room: 4 } };
    session.capability = 'player';
    editorApi.getDesignSnapshot.mockRejectedValue(new ApiError(404, {}));
    editorApi.getBuildDesign.mockResolvedValue({
      rev: 4,
      buildId: 'threaded-build',
      doc: { schemaVersion: 1, globals: {}, entities: {} },
      snapshotPublic: true,
      wasmRuntime: { family: 'emscripten', threads: true },
    });
    editorApi.getPlaySnapshot.mockResolvedValue({ id: 'snap_3', buildId: 'threaded-build', save });

    try {
      window.history.replaceState(null, '', entry);
      vi.stubGlobal('crossOriginIsolated', false);
      const initial = renderGame(entry);
      await waitFor(() => expect(replacePlayDocument).toHaveBeenCalledOnce());
      expect(editorApi.getBuildDesign).toHaveBeenCalledWith('game', 'threaded-build', 'snap_3');
      expect(editorApi.requestDraftGrant).toHaveBeenCalledWith('game', 'threaded-build', 'snap_3');
      expect(host.mountGameFrame).not.toHaveBeenCalled();
      expect(recordPlay).not.toHaveBeenCalled();
      initial.unmount();

      const url = vi.mocked(replacePlayDocument).mock.calls[0]![0];
      expect(Object.fromEntries(url.searchParams)).toEqual({
        build: 'threaded-build',
        snapshot: 'snap_3',
        wasmThreads: '1',
      });
      window.history.replaceState(null, '', url);
      vi.stubGlobal('crossOriginIsolated', true);
      renderGame(url.pathname + url.search);
      await waitFor(() =>
        expect(host.mountGameFrame).toHaveBeenCalledWith(
          expect.objectContaining({
            build: 'published',
            buildId: 'threaded-build',
            draftGrant: 'test-grant',
            wasmThreads: true,
          }),
        ),
      );
      const options = host.mountGameFrame.mock.lastCall?.[0];
      await act(async () => {
        await expect(options?.startupRestore?.({ saves: true })).resolves.toEqual(save);
      });
      expect(editorApi.getPlaySnapshot).toHaveBeenCalledWith('game', 'snap_3');
      expect(recordPlay).toHaveBeenCalledExactlyOnceWith('game', expect.any(AbortSignal), expect.any(String));
      expect(replacePlayDocument).toHaveBeenCalledOnce();
    } finally {
      window.history.replaceState(oldState, '', oldUrl);
      vi.unstubAllGlobals();
    }
  });

  it('fails a snapshot link without a build instead of using the current branch design', async () => {
    renderGame('/g/game?snapshot=snap_3');

    await waitFor(() => expect(window.__ogmSnapshot).toEqual({ id: 'snap_3', state: 'failed' }));
    expect(host.mountGameFrame).not.toHaveBeenCalled();
  });

  it('clears snapshot verification when the restored frame fails', async () => {
    renderGame('/g/game?build=build&snapshot=snap_3');
    await readyPlayFrame();
    const frame = host.mountGameFrame.mock.calls.at(-1)?.[0];
    act(() => frame?.onStartupRestored?.());
    await waitFor(() => expect(window.__ogmSnapshot?.state).toBe('restored'));

    act(() => frame?.onState?.({ bridgeState: 'error', errorCode: 'runtime_failed', dropped: 0 }));
    await screen.findByRole('button', { name: 'Try again' });
    expect(window.__ogmSnapshot).toBeUndefined();
  });

  it.each(['room=room-1', 'slice=1'])('rejects a snapshot link combined with %s', async (param) => {
    renderGame(`/g/game?build=build&snapshot=snap_3&${param}`);

    await waitFor(() => expect(window.__ogmSnapshot).toEqual({ id: 'snap_3', state: 'failed' }));
    expect(host.mountGameFrame).not.toHaveBeenCalled();
  });

  it('hides room invites during snapshot play', async () => {
    renderGame('/g/game?build=build&snapshot=snap_3');
    await readyPlayFrame();
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));

    expect(screen.queryByRole('button', { name: 'Invite' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Versions' })).toBeVisible();
  });

  it.each([
    { t: 'net.room.create', payload: { requestId: 'create', maxPlayers: 2 } },
    { t: 'net.room.join', payload: { requestId: 'join', invite: '/join/token' } },
  ])('rejects $t without contacting the room API during snapshot play', async (request) => {
    const fetchSpy = vi.fn<typeof fetch>(async () => Response.json({}, { status: 500 }));
    vi.stubGlobal('fetch', fetchSpy);
    renderGame('/g/game?build=build&snapshot=snap_3');
    await readyPlayFrame();

    act(() => {
      host.mountGameFrame.mock.calls.at(-1)?.[0]?.onRoomMessage?.({ v: 1, id: 'room-message', ...request });
    });

    await waitFor(() =>
      expect(host.controller.sendRoomMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          t: 'net.room.result',
          payload: expect.objectContaining({ requestId: request.payload.requestId, ok: false }),
        }),
      ),
    );
    const roomRequests = fetchSpy.mock.calls.filter(([url]) => /\/(?:rooms|join)\b/u.test(String(url)));
    expect(roomRequests).toHaveLength(0);
  });

  it('preserves snapshot progress when its artifact grant changes', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const original = { saveSchemaVersion: 1, data: { room: 4 } };
    const progress = { saveSchemaVersion: 1, data: { room: 8 } };
    editorApi.getPlaySnapshot.mockResolvedValue({ id: 'snap_3', buildId: 'build', save: original });
    const captureSave = vi.fn(async () => progress);
    Object.assign(host.controller, { captureSave });
    try {
      renderGame('/g/game?mode=play&build=build&snapshot=snap_3', client);
      await readyPlayFrame(undefined, true);
      act(() => host.mountGameFrame.mock.calls.at(-1)?.[0]?.onStartupRestored?.());
      const mounts = host.mountGameFrame.mock.calls.length;
      editorApi.requestDraftGrant.mockResolvedValue({ grant: 'renewed-grant' });
      await act(async () => {
        await client.invalidateQueries({ queryKey: ['draft-grant', 'game', 'build'] });
      });
      await waitFor(() => expect(host.mountGameFrame.mock.calls.length).toBeGreaterThan(mounts));
      expect(host.controller.pause).toHaveBeenCalled();
      expect(captureSave).toHaveBeenCalled();
      const next = host.mountGameFrame.mock.calls.at(-1)?.[0];
      expect(next).toMatchObject({
        draftGrant: 'renewed-grant',
        sceneGrant: 'renewed-grant',
        failStartupOnRestoreError: true,
      });
      await expect(next?.startupRestore?.({ saves: true })).resolves.toEqual(progress);
      expect(editorApi.putSave).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(host.controller, 'captureSave');
    }
  });

  it('keeps progress after restarting a snapshot without reporting the original snapshot restored', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const progress = { saveSchemaVersion: 1, data: { room: 8 } };
    Object.assign(host.controller, { captureSave: vi.fn(async () => progress) });
    try {
      renderGame('/g/game?build=build&snapshot=snap_3', client);
      await readyPlayFrame();
      act(() => host.mountGameFrame.mock.calls.at(-1)?.[0]?.onStartupRestored?.());
      await waitFor(() => expect(window.__ogmSnapshot?.state).toBe('restored'));

      const mountsBeforeRestart = host.mountGameFrame.mock.calls.length;
      fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
      fireEvent.click(within(screen.getByRole('dialog', { name: 'Paused' })).getByRole('button', { name: 'Restart' }));
      await waitFor(() => expect(host.mountGameFrame.mock.calls.length).toBeGreaterThan(mountsBeforeRestart));
      expect(host.mountGameFrame.mock.calls.at(-1)?.[0]?.startupRestore).toBeUndefined();
      await readyPlayFrame();
      expect(window.__ogmSnapshot).toBeUndefined();

      const mountsBeforeRenewal = host.mountGameFrame.mock.calls.length;
      editorApi.requestDraftGrant.mockResolvedValue({ grant: 'renewed-grant' });
      await act(async () => {
        await client.invalidateQueries({ queryKey: ['draft-grant', 'game', 'build'] });
      });
      await waitFor(() => expect(host.mountGameFrame.mock.calls.length).toBeGreaterThan(mountsBeforeRenewal));
      const next = host.mountGameFrame.mock.calls.at(-1)?.[0];
      await expect(next?.startupRestore?.({ saves: true })).resolves.toEqual(progress);
      act(() => {
        next?.onStartupRestored?.();
        next?.onState?.({ bridgeState: 'ready', dropped: 0 });
      });
      expect(window.__ogmSnapshot).toBeUndefined();

      editorApi.getBuildDesign.mockRejectedValueOnce(new ApiError(404, {}));
      await act(async () => {
        await client.invalidateQueries({ queryKey: ['build-design', 'game', 'build'] });
      });
      const retry = await screen.findByRole('button', { name: 'Try again' });
      const mountsBeforeRetry = host.mountGameFrame.mock.calls.length;
      fireEvent.click(retry);
      await waitFor(() => expect(host.mountGameFrame.mock.calls.length).toBeGreaterThan(mountsBeforeRetry));
      expect(host.mountGameFrame.mock.calls.at(-1)?.[0]?.startupRestore).toBeUndefined();
    } finally {
      Reflect.deleteProperty(host.controller, 'captureSave');
    }
  });

  it('keeps playing when snapshot progress cannot be captured for grant renewal', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const captureSave = vi.fn(async () => {
      throw new Error('not safe to save now');
    });
    Object.assign(host.controller, { captureSave });
    try {
      renderGame('/g/game?mode=play&build=build&snapshot=snap_3', client);
      await readyPlayFrame(undefined, true);
      const mounts = host.mountGameFrame.mock.calls.length;
      editorApi.requestDraftGrant.mockResolvedValue({ grant: 'renewed-grant' });
      await act(async () => {
        await client.invalidateQueries({ queryKey: ['draft-grant', 'game', 'build'] });
      });
      await waitFor(() => expect(captureSave).toHaveBeenCalled());
      expect(host.mountGameFrame).toHaveBeenCalledTimes(mounts);
      expect(host.controller.pause).not.toHaveBeenCalled();
      expect(editorApi.putSave).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(host.controller, 'captureSave');
    }
  });

  it('rechecks snapshot access before restoring a renewed continuation', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    Object.assign(host.controller, {
      captureSave: vi.fn(async () => ({ saveSchemaVersion: 1, data: { room: 8 } })),
    });
    try {
      renderGame('/g/game?mode=play&build=build&snapshot=snap_3', client);
      await readyPlayFrame(undefined, true);
      const mounts = host.mountGameFrame.mock.calls.length;
      editorApi.requestDraftGrant.mockResolvedValue({ grant: 'renewed-grant' });
      await act(async () => {
        await client.invalidateQueries({ queryKey: ['draft-grant', 'game', 'build'] });
      });
      await waitFor(() => expect(host.mountGameFrame.mock.calls.length).toBeGreaterThan(mounts));
      editorApi.getPlaySnapshot.mockRejectedValueOnce(new Error('snapshot not found'));
      const next = host.mountGameFrame.mock.calls.at(-1)?.[0];
      await expect(next?.startupRestore?.({ saves: true })).rejects.toThrow('snapshot not found');
      expect(editorApi.getPlaySnapshot).toHaveBeenCalledWith('game', 'snap_3');
      expect(editorApi.putSave).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(host.controller, 'captureSave');
    }
  });

  it.each([
    ['ready-timeout', false, false],
    ['first-frame-stalled', true, false],
    ['startup-restore-failed', false, true],
  ])('keeps snapshot progress after a renewed frame hits %s', async (errorCode, restored, manualRetry) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const progress = { saveSchemaVersion: 1, data: { room: 8 } };
    Object.assign(host.controller, { captureSave: vi.fn(async () => progress) });
    try {
      renderGame('/g/game?mode=play&build=build&snapshot=snap_3', client);
      await readyPlayFrame(undefined, true);
      const mounts = host.mountGameFrame.mock.calls.length;
      editorApi.requestDraftGrant.mockResolvedValue({ grant: 'renewed-grant' });
      await act(async () => {
        await client.invalidateQueries({ queryKey: ['draft-grant', 'game', 'build'] });
      });
      await waitFor(() => expect(host.mountGameFrame.mock.calls.length).toBeGreaterThan(mounts));
      const renewed = host.mountGameFrame.mock.calls.at(-1)?.[0];
      await expect(renewed?.startupRestore?.({ saves: true })).resolves.toEqual(progress);
      if (restored) act(() => renewed?.onStartupRestored?.());
      const beforeRetry = host.mountGameFrame.mock.calls.length;
      act(() => renewed?.onState?.({ bridgeState: 'error', errorCode, dropped: 0 }));
      if (manualRetry) fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
      await waitFor(() => expect(host.mountGameFrame.mock.calls.length).toBeGreaterThan(beforeRetry));
      const retry = host.mountGameFrame.mock.calls.at(-1)?.[0];
      await expect(retry?.startupRestore?.({ saves: true })).resolves.toEqual(progress);
      expect(editorApi.putSave).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(host.controller, 'captureSave');
    }
  });

  it('keeps a renewed snapshot paused while the global menu is open', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    Object.assign(host.controller, { captureSave: vi.fn(async () => ({ saveSchemaVersion: 1, data: {} })) });
    try {
      renderGame('/g/game?mode=play&build=build&snapshot=snap_3', client);
      await readyPlayFrame(undefined, true);
      fireEvent.click(screen.getByRole('button', { name: 'Global menu' }));
      const mounts = host.mountGameFrame.mock.calls.length;
      editorApi.requestDraftGrant.mockResolvedValue({ grant: 'renewed-grant' });
      await act(async () => {
        await client.invalidateQueries({ queryKey: ['draft-grant', 'game', 'build'] });
      });
      await waitFor(() => expect(host.mountGameFrame.mock.calls.length).toBeGreaterThan(mounts));
      expect(host.mountGameFrame.mock.calls.at(-1)?.[0]?.canResume?.()).toBe(false);
    } finally {
      Reflect.deleteProperty(host.controller, 'captureSave');
    }
  });

  it('keeps a snapshot paused if its menu closes during grant capture', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const progress = { saveSchemaVersion: 1, data: { room: 8 } };
    let finishCapture!: (save: typeof progress) => void;
    const captureSave = vi
      .fn()
      .mockResolvedValueOnce(progress)
      .mockImplementationOnce(() => new Promise((resolve) => (finishCapture = resolve)));
    let held = false;
    const effectiveResume = vi.fn();
    host.controller.resume.mockImplementation(() => {
      if (!held) effectiveResume();
    });
    const holdPause = vi.fn(() => {
      held = true;
      host.controller.pause();
      return (resume: boolean) => {
        held = false;
        if (resume) host.controller.resume();
      };
    });
    Object.assign(host.controller, { captureSave, holdPause });
    try {
      renderGame('/g/game?mode=play&build=build&snapshot=snap_3', client);
      await readyPlayFrame(undefined, true);
      fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
      const mounts = host.mountGameFrame.mock.calls.length;
      editorApi.requestDraftGrant.mockResolvedValue({ grant: 'renewed-grant' });
      await act(async () => {
        await client.invalidateQueries({ queryKey: ['draft-grant', 'game', 'build'] });
      });
      await waitFor(() => expect(captureSave).toHaveBeenCalledTimes(2));
      expect(holdPause).toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
      expect(effectiveResume).not.toHaveBeenCalled();
      await act(async () => finishCapture(progress));
      await waitFor(() => expect(host.mountGameFrame.mock.calls.length).toBeGreaterThan(mounts));
      await expect(host.mountGameFrame.mock.calls.at(-1)?.[0]?.startupRestore?.({ saves: true })).resolves.toEqual(
        progress,
      );
    } finally {
      Reflect.deleteProperty(host.controller, 'captureSave');
      Reflect.deleteProperty(host.controller, 'holdPause');
      host.controller.resume.mockReset();
    }
  });

  it('resumes the original snapshot frame on return after renewal capture fails in the background', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const progress = { saveSchemaVersion: 1, data: { room: 8 } };
    let rejectCapture!: (error: Error) => void;
    const captureSave = vi
      .fn()
      .mockResolvedValueOnce(progress)
      .mockImplementationOnce(() => new Promise((_resolve, reject) => (rejectCapture = reject)));
    const releasePause = vi.fn();
    Object.assign(host.controller, { captureSave, holdPause: () => releasePause });
    try {
      renderGame('/g/game?mode=play&build=build&snapshot=snap_3', client);
      await readyPlayFrame(undefined, true);
      const mounts = host.mountGameFrame.mock.calls.length;
      editorApi.requestDraftGrant.mockResolvedValue({ grant: 'renewed-grant' });
      await act(async () => {
        await client.invalidateQueries({ queryKey: ['draft-grant', 'game', 'build'] });
      });
      await waitFor(() => expect(captureSave).toHaveBeenCalledTimes(2));
      host.controller.resume.mockClear();
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
      await act(async () => rejectCapture(new Error('cannot save')));
      expect(releasePause).toHaveBeenCalledWith(false);
      expect(host.controller.resume).not.toHaveBeenCalled();

      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
      act(() => document.dispatchEvent(new Event('visibilitychange')));
      expect(host.controller.resume).toHaveBeenCalledOnce();
      expect(host.mountGameFrame).toHaveBeenCalledTimes(mounts);
    } finally {
      Reflect.deleteProperty(document, 'visibilityState');
      Reflect.deleteProperty(host.controller, 'captureSave');
      Reflect.deleteProperty(host.controller, 'holdPause');
    }
  });

  it('resumes a stopped editor after renewing its snapshot frame', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    Object.assign(host.controller, { captureSave: vi.fn(async () => ({ saveSchemaVersion: 1, data: {} })) });
    try {
      renderGame('/g/game?mode=edit&build=build&snapshot=snap_3', client);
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
              categories: [{ id: 'actors', label: 'Actors', kind: 'items' }],
              items: [{ prefab: 'skeleton', label: 'Skeleton', category: 'actors' }],
            },
            tools: ['select', 'place'],
            gizmos: {},
            saves: true,
            overrides: { aliases: {}, retired: [] },
          },
        });
      });
      fireEvent.click(await screen.findByLabelText('Game editor'));
      fireEvent.click(await screen.findByRole('button', { name: 'Skeleton' }));
      await waitFor(() => expect(host.controller.setMode).toHaveBeenLastCalledWith('edit'));
      const mounts = host.mountGameFrame.mock.calls.length;
      editorApi.requestDraftGrant.mockResolvedValue({ grant: 'renewed-grant' });
      await act(async () => {
        await client.invalidateQueries({ queryKey: ['draft-grant', 'game', 'build'] });
      });
      await waitFor(() => expect(host.mountGameFrame.mock.calls.length).toBeGreaterThan(mounts));
      expect(host.mountGameFrame.mock.calls.at(-1)?.[0]?.canResume?.()).toBe(false);
      await readyPlayFrame(undefined, true, [], false);
      host.controller.resume.mockClear();
      fireEvent.click(screen.getByRole('button', { name: 'Play' }));
      await waitFor(() => expect(host.controller.resume).toHaveBeenCalled());
    } finally {
      Reflect.deleteProperty(host.controller, 'captureSave');
    }
  }, 10_000);

  it('resumes a renewed editor snapshot after the tab becomes visible', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    Object.assign(host.controller, { captureSave: vi.fn(async () => ({ saveSchemaVersion: 1, data: {} })) });
    try {
      renderGame('/g/game?mode=edit&build=build&snapshot=snap_3', client);
      await readyPlayFrame(undefined, true, [], false);
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
      const mounts = host.mountGameFrame.mock.calls.length;
      editorApi.requestDraftGrant.mockResolvedValue({ grant: 'renewed-grant' });
      await act(async () => {
        await client.invalidateQueries({ queryKey: ['draft-grant', 'game', 'build'] });
      });
      await waitFor(() => expect(host.mountGameFrame.mock.calls.length).toBeGreaterThan(mounts));
      expect(host.mountGameFrame.mock.calls.at(-1)?.[0]?.canResume?.()).toBe(false);
      await readyPlayFrame(undefined, true, [], false);
      host.controller.resume.mockClear();
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
      act(() => document.dispatchEvent(new Event('visibilitychange')));
      await waitFor(() => expect(host.controller.resume).toHaveBeenCalled());
    } finally {
      Reflect.deleteProperty(document, 'visibilityState');
      Reflect.deleteProperty(host.controller, 'captureSave');
    }
  });

  it('keeps a restored snapshot mounted through branch updates and clears its marker on a frame retry', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    editorApi.getPlaySnapshot.mockResolvedValue({
      id: 'snap_3',
      buildId: 'build',
      save: { saveSchemaVersion: 1, data: {} },
    });
    renderGame('/g/game?mode=play&build=build&snapshot=snap_3', client);
    await readyPlayFrame(undefined, true);
    const first = host.mountGameFrame.mock.calls.at(-1)![0]!;
    act(() => first.onStartupRestored?.());
    await waitFor(() => expect(window.__ogmSnapshot).toEqual({ id: 'snap_3', state: 'restored' }));
    const mounts = host.mountGameFrame.mock.calls.length;
    editorApi.getDesignSnapshot.mockResolvedValue({
      rev: 5,
      buildId: 'build',
      doc: { schemaVersion: 1, globals: { changed: 1 }, entities: {} },
    });
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['design'] });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(host.mountGameFrame).toHaveBeenCalledTimes(mounts);
    expect(window.__ogmSnapshot).toEqual({ id: 'snap_3', state: 'restored' });

    act(() => first.onState?.({ bridgeState: 'error', dropped: 0, errorCode: 'first-frame-stalled' }));
    await waitFor(() => expect(host.mountGameFrame.mock.calls.length).toBeGreaterThan(mounts));
    expect(window.__ogmSnapshot).toBeUndefined();
    act(() => first.onStartupRestored?.());
    expect(window.__ogmSnapshot).toBeUndefined();
  });

  it('keeps snapshot progress through a temporary design refetch failure and closes on revocation', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderGame('/g/game?build=build&snapshot=snap_3', client);
    await readyPlayFrame();
    act(() => host.mountGameFrame.mock.calls.at(-1)?.[0]?.onStartupRestored?.());
    await waitFor(() => expect(window.__ogmSnapshot).toEqual({ id: 'snap_3', state: 'restored' }));
    const disposals = host.controller.dispose.mock.calls.length;
    const refetchDesign = async (status: number) => {
      editorApi.getBuildDesign.mockRejectedValueOnce(new ApiError(status, {}));
      await act(async () => {
        await client.invalidateQueries({ queryKey: ['build-design', 'game', 'build'] });
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    };

    await refetchDesign(503);
    expect(host.controller.dispose).toHaveBeenCalledTimes(disposals);
    expect(window.__ogmSnapshot).toEqual({ id: 'snap_3', state: 'restored' });
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();

    await refetchDesign(404);
    await waitFor(() => expect(host.controller.dispose).toHaveBeenCalledTimes(disposals + 1));
    expect(window.__ogmSnapshot).toEqual({ id: 'snap_3', state: 'failed' });
    expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible();

    const mounts = host.mountGameFrame.mock.calls.length;
    await refetchDesign(503);
    expect(host.mountGameFrame).toHaveBeenCalledTimes(mounts);
    expect(window.__ogmSnapshot).toEqual({ id: 'snap_3', state: 'failed' });

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalledTimes(mounts + 1));
  });

  it('closes a running player snapshot when its grant renewal is denied', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    session.capability = 'player';
    editorApi.getGame.mockResolvedValue({ id: 'game', title: 'Goblin Cellar', ownerId: 'other', visibility: 'listed' });
    editorApi.getBuildDesign.mockResolvedValue({
      rev: 0,
      buildId: 'build',
      doc: { schemaVersion: 1, globals: {}, entities: {} },
      snapshotPublic: true,
    });
    renderGame('/g/game?build=build&snapshot=snap_3', client);
    await readyPlayFrame();
    act(() => host.mountGameFrame.mock.calls.at(-1)?.[0]?.onStartupRestored?.());
    await waitFor(() => expect(window.__ogmSnapshot).toEqual({ id: 'snap_3', state: 'restored' }));
    const disposals = host.controller.dispose.mock.calls.length;
    const mounts = host.mountGameFrame.mock.calls.length;
    const refetchGrant = async (status: number) => {
      editorApi.requestDraftGrant.mockRejectedValueOnce(new ApiError(status, {}));
      await act(async () => {
        await client.invalidateQueries({ queryKey: ['draft-grant', 'game', 'build'] });
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    };

    await refetchGrant(503);
    expect(host.controller.dispose).toHaveBeenCalledTimes(disposals);
    expect(window.__ogmSnapshot).toEqual({ id: 'snap_3', state: 'restored' });

    await refetchGrant(404);
    await waitFor(() => expect(host.controller.dispose).toHaveBeenCalledTimes(disposals + 1));
    expect(window.__ogmSnapshot).toEqual({ id: 'snap_3', state: 'failed' });

    await refetchGrant(503);
    expect(host.mountGameFrame).toHaveBeenCalledTimes(mounts);
    expect(window.__ogmSnapshot).toEqual({ id: 'snap_3', state: 'failed' });

    await refetchGrant(404);
    editorApi.requestDraftGrant.mockResolvedValue({ grant: 'replacement-grant' });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() =>
      expect(host.mountGameFrame).toHaveBeenLastCalledWith(
        expect.objectContaining({ draftGrant: 'replacement-grant' }),
      ),
    );
  });

  it('does not substitute the current release for a player snapshot link to a different build', async () => {
    session.capability = 'player';
    editorApi.getGame.mockResolvedValue({ id: 'game', title: 'Goblin Cellar', ownerId: 'other', visibility: 'listed' });
    mockPublishedBuild();
    editorApi.getBuildDesign.mockImplementation(async (_gameId: string, buildId: string) => {
      if (buildId === 'old-build') throw new Error('build_not_found');
      return { rev: 0, buildId: 'build', doc: { schemaVersion: 1, globals: {}, entities: {} } };
    });
    renderGame('/g/game?build=old-build&snapshot=snap_old');
    await waitFor(() => expect(editorApi.getBuildDesign).toHaveBeenCalledWith('game', 'old-build', 'snap_old'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible());
    expect(host.mountGameFrame).not.toHaveBeenCalled();
    expect(window.__ogmSnapshot).toEqual({ id: 'snap_old', state: 'failed' });
  });

  it('opens a player snapshot on its captured build even when the current release design fails', async () => {
    session.capability = 'player';
    editorApi.getGame.mockResolvedValue({ id: 'game', title: 'Goblin Cellar', ownerId: 'other', visibility: 'listed' });
    mockPublishedBuild();
    editorApi.getBuildDesign.mockImplementation(async (_gameId: string, buildId: string) => {
      if (buildId === 'build') throw new Error('current_release_unavailable');
      return { rev: 0, buildId, doc: { schemaVersion: 1, globals: {}, entities: {} }, snapshotPublic: true };
    });
    renderGame('/g/game?build=old-build&snapshot=snap_old');
    await waitFor(() => expect(editorApi.getBuildDesign).toHaveBeenCalledWith('game', 'old-build', 'snap_old'));
    await waitFor(() => expect(editorApi.requestDraftGrant).toHaveBeenCalledWith('game', 'old-build', 'snap_old'));
    await waitFor(() =>
      expect(host.mountGameFrame).toHaveBeenCalledWith(
        expect.objectContaining({
          buildId: 'old-build',
          build: 'published',
          draftGrant: 'test-grant',
          sceneGrant: 'test-grant',
        }),
      ),
    );
    expect(editorApi.requestSceneGrant).not.toHaveBeenCalled();
    expect(host.mountGameFrame.mock.lastCall?.[0]).not.toHaveProperty('refreshSceneGrant');
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it.each(['player', 'admin'] as const)(
    'keeps a capture permit and the shown design when a non-editor %s shares a running build',
    async (role) => {
      session.capability = role === 'player' ? 'player' : 'creator';
      session.platformRole = role === 'admin' ? 'admin' : 'none';
      editorApi.getGame.mockResolvedValue({
        id: 'game',
        title: 'Goblin Cellar',
        ownerId: 'other',
        visibility: 'listed',
      });
      mockPublishedBuild();
      editorApi.getBuildDesign.mockResolvedValue({
        rev: 0,
        buildId: 'build',
        doc: { schemaVersion: 1, globals: {}, entities: {} },
        snapshotPermit: 'permit',
      });
      editorApi.getDesignSnapshot.mockResolvedValue({
        rev: 0,
        buildId: 'build',
        doc: { schemaVersion: 1, globals: {}, entities: {} },
        snapshotPermit: 'permit',
      });
      const save = { saveSchemaVersion: 1, data: { room: 4 } };
      const playingDesign = { rev: 0, buildId: 'build', doc: { schemaVersion: 1, globals: {}, entities: {} } };
      Object.assign(host.controller, { captureSave: vi.fn(async () => save), captureDesign: () => playingDesign });
      editorApi.createPlaySnapshot.mockResolvedValue({ id: 'snap_new', gameId: 'game', buildId: 'build' });
      vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn(async () => undefined) } });
      try {
        renderGame('/g/game');
        await readyPlayFrame();
        await waitFor(() =>
          expect(role === 'player' ? editorApi.getBuildDesign : editorApi.getDesignSnapshot).toHaveBeenCalled(),
        );
        fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
        fireEvent.click(screen.getAllByRole('button', { name: 'Share this moment' })[0]!);
        await waitFor(() =>
          expect(editorApi.createPlaySnapshot).toHaveBeenCalledWith(
            'game',
            expect.objectContaining({ playingDesign, snapshotPermit: 'permit' }),
          ),
        );
      } finally {
        Reflect.deleteProperty(host.controller, 'captureSave');
        Reflect.deleteProperty(host.controller, 'captureDesign');
      }
    },
  );

  it('does not remount a running game when only its capture permit refreshes', async () => {
    session.capability = 'player';
    editorApi.getGame.mockResolvedValue({ id: 'game', title: 'Goblin Cellar', ownerId: 'other', visibility: 'listed' });
    mockPublishedBuild();
    let issued = 0;
    editorApi.getBuildDesign.mockImplementation(async () => ({
      rev: 0,
      buildId: 'build',
      doc: { schemaVersion: 1, globals: {}, entities: {} },
      snapshotPermit: `permit-${++issued}`,
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const save = { saveSchemaVersion: 1, data: {} };
    const shown = { rev: 0, buildId: 'build', doc: { schemaVersion: 1, globals: {}, entities: {} } };
    Object.assign(host.controller, { captureSave: vi.fn(async () => save), captureDesign: () => shown });
    editorApi.createPlaySnapshot.mockResolvedValue({ id: 'snap_new', gameId: 'game', buildId: 'build' });
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn(async () => undefined) } });
    try {
      renderGame('/g/game', client);
      await readyPlayFrame();
      expect(host.mountGameFrame).toHaveBeenCalledTimes(1);
      await act(async () => {
        await client.invalidateQueries({ queryKey: ['design'] });
      });
      await waitFor(() => expect(issued).toBe(2));
      expect(host.mountGameFrame).toHaveBeenCalledTimes(1);
      fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
      fireEvent.click(screen.getAllByRole('button', { name: 'Share this moment' })[0]!);
      await waitFor(() =>
        expect(editorApi.createPlaySnapshot).toHaveBeenCalledWith(
          'game',
          expect.objectContaining({ snapshotPermit: 'permit-1', playingDesign: shown }),
        ),
      );
    } finally {
      Reflect.deleteProperty(host.controller, 'captureSave');
      Reflect.deleteProperty(host.controller, 'captureDesign');
    }
  });

  it('does not keep a snapshot if the mounted design changes and returns while the game serializes', async () => {
    session.capability = 'player';
    editorApi.getGame.mockResolvedValue({ id: 'game', title: 'Goblin Cellar', ownerId: 'other', visibility: 'listed' });
    mockPublishedBuild();
    let finish!: (save: { saveSchemaVersion: number; data: object }) => void;
    const captureSave = vi.fn(
      () => new Promise<{ saveSchemaVersion: number; data: object }>((resolve) => (finish = resolve)),
    );
    const design = { rev: 0, buildId: 'build', doc: { schemaVersion: 1, globals: {}, entities: {} } };
    let designVersion = 1;
    Object.assign(host.controller, {
      captureSave,
      captureDesign: () => design,
      captureDesignVersion: () => designVersion,
    });
    try {
      renderGame('/g/game');
      await readyPlayFrame();
      fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
      fireEvent.click(screen.getAllByRole('button', { name: 'Share this moment' })[0]!);
      await waitFor(() => expect(captureSave).toHaveBeenCalled());
      designVersion += 1;
      await act(async () => {
        finish({ saveSchemaVersion: 1, data: { room: 4 } });
        await Promise.resolve();
      });
      expect(editorApi.createPlaySnapshot).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(host.controller, 'captureSave');
      Reflect.deleteProperty(host.controller, 'captureDesign');
      Reflect.deleteProperty(host.controller, 'captureDesignVersion');
    }
  });

  it('forwards the source snapshot when sharing again from its restored moment', async () => {
    session.capability = 'player';
    editorApi.getGame.mockResolvedValue({ id: 'game', title: 'Goblin Cellar', ownerId: 'other', visibility: 'listed' });
    mockPublishedBuild();
    const save = { saveSchemaVersion: 1, data: { room: 4 } };
    Object.assign(host.controller, {
      captureSave: vi.fn(async () => save),
      captureDesign: () => ({ rev: 0, buildId: 'build', doc: { schemaVersion: 1, globals: {}, entities: {} } }),
    });
    editorApi.createPlaySnapshot.mockResolvedValue({ id: 'snap_new', gameId: 'game', buildId: 'build' });
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn(async () => undefined) } });
    try {
      renderGame('/g/game?build=build&snapshot=snap_old');
      await readyPlayFrame();
      fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
      fireEvent.click(screen.getAllByRole('button', { name: 'Share this moment' })[0]!);
      await waitFor(() =>
        expect(editorApi.createPlaySnapshot).toHaveBeenCalledWith(
          'game',
          expect.objectContaining({ sourceSnapshotId: 'snap_old', save }),
        ),
      );
    } finally {
      Reflect.deleteProperty(host.controller, 'captureSave');
      Reflect.deleteProperty(host.controller, 'captureDesign');
    }
  });

  it('does not reuse a creator snapshot design or grant after the account changes', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 } } });
    editorApi.getBuildDesign.mockResolvedValue({
      rev: 0,
      buildId: 'old-build',
      doc: { schemaVersion: 1, globals: {}, entities: {} },
    });
    const creator = renderGame('/g/game?build=old-build&snapshot=snap_old', client);
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
    creator.unmount();
    host.mountGameFrame.mockClear();
    session.userId = 'other';
    session.capability = 'player';
    editorApi.getGame.mockResolvedValue({ id: 'game', title: 'Goblin Cellar', ownerId: 'owner', visibility: 'listed' });
    mockPublishedBuild();
    editorApi.getBuildDesign.mockImplementation(async (_gameId: string, buildId: string) => {
      if (buildId === 'old-build') throw new Error('build_not_found');
      return { rev: 0, buildId: 'build', doc: { schemaVersion: 1, globals: {}, entities: {} } };
    });
    renderGame('/g/game?build=old-build&snapshot=snap_old', client);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible());
    expect(host.mountGameFrame).not.toHaveBeenCalled();
    expect(editorApi.getBuildDesign.mock.calls.filter(([, buildId]) => buildId === 'old-build')).toHaveLength(2);
  });

  it('shapes the edit preview like the window, with no orientation buttons', async () => {
    const { container } = renderGame('/g/game?mode=edit');
    await waitFor(() => expect(container.querySelector('.edit-workspace-chat aiur-composer')).not.toBeNull());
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
    expect(screen.getByTestId('location-search')).toHaveTextContent('?mode=edit&v=main&scene=map');
    expect(screen.getByTestId('location-search')).not.toHaveTextContent('assetPicker');
    fireEvent.click(screen.getByRole('button', { name: 'Lighting' }));
    const lightingDraft = screen.getByRole('slider', { name: 'Brightness' });
    fireEvent.change(lightingDraft, { target: { value: '0.6' } });
    const mapDraft = screen.getByRole('textbox', { name: 'Map draft' });
    fireEvent.change(mapDraft, { target: { value: 'unsaved map' } });
    host.controller.setMode.mockClear();
    host.controller.pause.mockClear();
    host.controller.resume.mockClear();
    const editorUnderlay = document.querySelector('[data-game-underlay]')!;
    expect(editorUnderlay).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Add from the catalogue' }));
    expect(await screen.findByTestId('catalogue-child')).toBeVisible();
    expect(document.querySelector('.editor-asset-picker')).toBeNull();
    expect(document.querySelector('[data-game-underlay]')).toHaveAttribute('inert');
    expect(editorUnderlay).not.toBeVisible();
    expect(document.querySelector('.game-screen.is-editing')).not.toBeNull();
    expect(screen.getByTestId('location-search')).toHaveTextContent('mode=edit');
    expect(screen.getByTestId('location-search')).toHaveTextContent('v=main');
    expect(lightingDraft).toHaveValue('0.6');
    expect(mapDraft).toHaveValue('unsaved map');
    expect(host.controller.setMode).toHaveBeenLastCalledWith('edit');
    expect(host.controller.pause).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Return to editor' }));
    expect(editorUnderlay).toBeVisible();
    expect(screen.getByRole('slider', { name: 'Brightness' })).toHaveValue('0.6');
    expect(screen.getByRole('textbox', { name: 'Map draft' })).toHaveValue('unsaved map');
    expect(host.controller.setMode).toHaveBeenLastCalledWith('play');
    expect(host.controller.resume).toHaveBeenCalled();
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

  it('offers an icon-only play control and keeps editor navigation in the menu', async () => {
    const { container } = renderGame('/g/game?mode=edit');
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
    expect(container.querySelector('.play-bar')).not.toBeInTheDocument();
    const play = screen.getByRole('button', { name: 'Play' });
    expect(play.closest('[data-focus-zone]')).toHaveAttribute('data-focus-zone', 'editor-bar');
    expect(play.textContent).toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    expect(screen.getByRole('button', { name: 'Games' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Ask for a change' })).toBeVisible();
    fireEvent.click(within(screen.getByRole('group', { name: 'Menu' })).getByRole('button', { name: 'Play' }));
    await waitFor(() => expect(container.querySelector('.game-screen.is-playing')).toBeVisible());
  });
  it('forwards scenario and seed to the game while retaining edit mode', async () => {
    const { container } = renderGame('/g/game?scenario=combat-chain&seed=7&mode=edit&room=room-1');
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
    expect(host.mountGameFrame.mock.calls.at(-1)?.[0]?.params).toEqual({ scenario: 'combat-chain', seed: '7' });
    expect(container.querySelector('.game-screen.is-playing')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Play' })).toBeVisible();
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
  it('keeps a same-build snapshot read-only in edit mode', async () => {
    const reviewed = { rev: 1, buildId: 'build', doc: { schemaVersion: 1, globals: { g: 1 }, entities: {} } };
    editorApi.getBuildDesign.mockResolvedValue(reviewed);
    renderGame('/g/game?mode=edit&build=build&snapshot=snap_reviewed');
    await readyPlayFrame(undefined, false, [], false);
    expect(editorApi.acquireLease).not.toHaveBeenCalled();
    for (const [, doc] of host.controller.applyDesign.mock.calls) expect(doc).toEqual(reviewed.doc);
    const options = host.mountGameFrame.mock.calls.at(-1)?.[0];
    expect(options?.startupRestore).toBeTypeOf('function');
    expect(window.__ogmSnapshot).toBeUndefined();
    act(() => options?.onStartupRestored?.());
    expect(window.__ogmSnapshot).toEqual({ id: 'snap_reviewed', state: 'restored' });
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
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));

    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));

    await waitFor(() => expect(editorApi.acquireLease).toHaveBeenCalledWith('game', 'main', expect.any(String)));
    expect(host.controller.setMode).toHaveBeenCalledWith('play');
    expect(container.querySelector('.game-screen.is-editing')).toBeVisible();
    expect(container.querySelector('.play-bar')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Play' })).toBeVisible();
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

    expect(await screen.findByText('Read only')).toBeVisible();
  });

  it('marks and mounts the current release as published', async () => {
    editorApi.getOptionalPublished.mockResolvedValue({
      available: true,
      modified: true,
      etag: '"release"',
      value: { gameId: 'game', buildId: 'build', id: 'release' },
    });

    renderGame('/g/game?mode=edit');

    await waitFor(() =>
      expect(host.mountGameFrame).toHaveBeenLastCalledWith(expect.objectContaining({ build: 'published' })),
    );
  });

  it('saves startup awards and progress for the published frame only', async () => {
    mockPublishedBuild();
    const published = renderGame('/g/game?mode=play');
    await waitFor(() =>
      expect(host.mountGameFrame).toHaveBeenLastCalledWith(
        expect.objectContaining({ build: 'published', buildId: 'build' }),
      ),
    );
    const achievementWrites = mockAchievementWrites();

    const onEvent = host.mountGameFrame.mock.lastCall![0]!.onEvent!;
    onEvent('achievement', { op: 'award', key: 'open-crypt', releaseId: 'untrusted' });
    await readyPlayFrame();
    onEvent('achievement', { op: 'progress', key: 'find-keys', value: 2 });

    expect(achievementWrites()).toEqual([
      [
        '/api/v1/games/game/achievements/award',
        expect.objectContaining({
          method: 'POST',
          credentials: 'include',
          body: JSON.stringify({ key: 'open-crypt', releaseId: 'release' }),
        }),
      ],
      [
        '/api/v1/games/game/achievements/progress',
        expect.objectContaining({
          method: 'POST',
          credentials: 'include',
          body: JSON.stringify({ key: 'find-keys', value: 2, releaseId: 'release' }),
        }),
      ],
    ]);

    published.unmount();
    host.mountGameFrame.mockClear();
    editorApi.getOptionalPublished.mockResolvedValue({ available: false });
    renderGame('/g/game?mode=play');
    await waitFor(() =>
      expect(host.mountGameFrame).toHaveBeenLastCalledWith(expect.objectContaining({ build: 'draft' })),
    );

    const publishedWrites = achievementWrites().length;
    const onDraftEvent = host.mountGameFrame.mock.lastCall![0]!.onEvent!;
    onDraftEvent('achievement', { op: 'award', key: 'open-crypt' });
    onDraftEvent('achievement', { op: 'progress', key: 'find-keys', value: 2 });
    expect(achievementWrites()).toHaveLength(publishedWrites);
  });

  it('plays as published without writing achievements when release identity is incomplete', async () => {
    session.capability = 'player';
    editorApi.getOptionalPublished.mockResolvedValue({
      available: true,
      modified: true,
      value: { gameId: 'game', buildId: 'build' },
    });
    renderGame('/g/game?mode=play');
    await readyPlayFrame();
    expect(host.mountGameFrame).toHaveBeenLastCalledWith(expect.objectContaining({ build: 'published' }));
    expect(editorApi.requestDraftGrant).not.toHaveBeenCalled();
    const achievementWrites = mockAchievementWrites();

    host.mountGameFrame.mock.lastCall![0]!.onEvent!('achievement', { op: 'award', key: 'open-crypt' });

    expect(achievementWrites()).toEqual([]);
  });

  it.each(['snapshot=captured', 'slice=1'])(
    'keeps preview achievements and play events local for %s',
    async (previewQuery) => {
      session.capability = 'player';
      mockPublishedBuild();
      editorApi.getBuildDesign.mockResolvedValue({
        rev: 0,
        buildId: 'build',
        branchId: 'b_01K8Z6Y7X8P9Q0R1S2T3V4W5X7',
        doc: { schemaVersion: 1, globals: {}, entities: {} },
        snapshotPublic: true,
      });
      renderGame(`/g/game?build=build&${previewQuery}`);
      await waitFor(() =>
        expect(host.mountGameFrame).toHaveBeenLastCalledWith(expect.objectContaining({ build: 'published' })),
      );
      await readyPlayFrame();
      const achievementWrites = mockAchievementWrites();

      host.mountGameFrame.mock.lastCall![0]!.onEvent!('achievement', { op: 'award', key: 'open-crypt' });
      act(() => {
        for (const [callback] of host.controller.onEvent.mock.calls) callback('checkpoint', {});
        window.dispatchEvent(new Event('pagehide'));
      });

      expect(achievementWrites()).toEqual([]);
    },
  );

  it('keeps snapshot achievements and play events isolated while leaving its link', async () => {
    session.capability = 'player';
    mockPublishedBuild();
    editorApi.getBuildDesign.mockResolvedValue({
      rev: 0,
      buildId: 'build',
      branchId: 'b_01K8Z6Y7X8P9Q0R1S2T3V4W5X7',
      doc: { schemaVersion: 1, globals: {}, entities: {} },
      snapshotPublic: true,
    });
    const beforeFrameCleanup = vi.fn();
    function ExitSnapshot() {
      const { search } = useLocation();
      const navigate = useNavigate();
      useLayoutEffect(() => {
        if (!search) beforeFrameCleanup();
      }, [search]);
      return <button onClick={() => navigate('/g/game')}>Leave snapshot</button>;
    }

    renderGame('/g/game?build=build&snapshot=captured', undefined, { routeProbe: <ExitSnapshot /> });
    await readyPlayFrame();
    const snapshotFrame = host.mountGameFrame.mock.lastCall![0]!;
    const disposals = host.controller.dispose.mock.calls.length;
    beforeFrameCleanup.mockImplementation(() => {
      expect(host.controller.dispose).toHaveBeenCalledTimes(disposals);
      snapshotFrame.onEvent?.('achievement', { op: 'award', key: 'open-crypt' });
    });
    const fetch = vi.fn(async () => Response.json({ newlyAwarded: true }));
    vi.stubGlobal('fetch', fetch);

    fireEvent.click(screen.getByRole('button', { name: 'Leave snapshot' }));

    expect(beforeFrameCleanup).toHaveBeenCalledOnce();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('disposes the frame before returning to Games', async () => {
    renderGame();
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Leave game' }));

    expect(await screen.findByRole('heading', { name: 'Games destination' })).toBeVisible();
    expect(host.controller.dispose).toHaveBeenCalled();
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

  it('refreshes a pending logo until the game shows its first frame', async () => {
    editorApi.getGame.mockResolvedValue({ id: 'game', title: 'Goblin Cellar', canEdit: true, logoStatus: 'pending' });
    vi.useFakeTimers();
    const view = renderGame();
    try {
      await act(async () => vi.advanceTimersByTimeAsync(10));
      expect(screen.getByRole('progressbar', { name: 'Loading' })).toBeVisible();
      await act(async () => vi.advanceTimersByTimeAsync(5500));
      expect(editorApi.getGame).toHaveBeenCalledTimes(2);

      expect(host.mountGameFrame).toHaveBeenCalled();
      act(() => {
        host.mountGameFrame.mock.calls.at(-1)?.[0]?.onState?.({
          bridgeState: 'ready',
          dropped: 0,
          firstFrame: true,
          load: { phase: 'ready', loaded: 1, total: 1, done: true },
        });
      });

      await act(async () => vi.advanceTimersByTimeAsync(5000));
      expect(editorApi.getGame).toHaveBeenCalledTimes(2);
    } finally {
      view.unmount();
      vi.useRealTimers();
    }
  });

  it('keeps the draft frame loading when a logo refresh fails', async () => {
    editorApi.getGame
      .mockResolvedValueOnce({ id: 'game', title: 'Goblin Cellar', canEdit: true, logoStatus: 'pending' })
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ id: 'game', title: 'Goblin Cellar', canEdit: true, logoUrl: '/generated-logo.png' });
    vi.useFakeTimers();
    const view = renderGame();
    try {
      await act(async () => vi.advanceTimersByTimeAsync(10));
      expect(host.mountGameFrame).toHaveBeenCalledTimes(1);
      const publishedReads = editorApi.getOptionalPublished.mock.calls.length;

      await act(async () => vi.advanceTimersByTimeAsync(5500));
      expect(editorApi.getGame).toHaveBeenCalledTimes(2);
      expect(editorApi.getOptionalPublished).toHaveBeenCalledTimes(publishedReads);
      expect(host.controller.dispose).not.toHaveBeenCalled();

      await act(async () => vi.advanceTimersByTimeAsync(5500));
      expect(view.container.querySelector('.game-loading-logo')).toHaveAttribute('src', '/generated-logo.png');
    } finally {
      view.unmount();
      vi.useRealTimers();
    }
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

  it.each([
    ['runtime-unsupported', /isn.t available to play here yet/i],
    ['runtime-out-of-memory', /doesn.t have enough memory to run this game/i],
  ])('explains %s without automatically reloading', async (errorCode, message) => {
    renderGame();
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalledTimes(1));
    act(() =>
      host.mountGameFrame.mock.calls.at(-1)?.[0]?.onState?.({
        bridgeState: 'error',
        dropped: 0,
        errorCode,
        error: 'threads',
      }),
    );
    expect(await screen.findByText(message)).toBeVisible();
    expect(host.mountGameFrame).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('refuses an unsupported build from its metadata before mounting its frame', async () => {
    editorApi.getDesignSnapshot.mockResolvedValue({
      rev: 4,
      buildId: 'build',
      doc: { schemaVersion: 1, globals: {}, entities: {} },
      wasmRuntime: { family: 'wasm', features: ['simd'] },
    });
    const validate = vi.spyOn(WebAssembly, 'validate').mockReturnValue(false);
    try {
      renderGame();
      expect(await screen.findByText(/isn.t available to play here yet/i)).toBeVisible();
      expect(host.mountGameFrame).not.toHaveBeenCalled();
    } finally {
      validate.mockRestore();
    }
  });

  it.each([
    '/g/game?scenario=town&seed=42#scene',
    '/g/game//?scenario=town&seed=42#scene',
    '/g/game//?scenario=town&seed=42&wasmThreads=1#scene',
  ])('canonicalizes %s for isolation and records no play before reload', async (entry) => {
    const oldLocation = window.location.href;
    window.history.replaceState(null, '', entry);
    vi.stubGlobal('crossOriginIsolated', false);
    editorApi.getDesignSnapshot.mockResolvedValue({
      rev: 4,
      buildId: 'build',
      doc: { schemaVersion: 1, globals: {}, entities: {} },
      wasmRuntime: { family: 'emscripten', threads: true },
    });
    try {
      renderGame(entry);
      await waitFor(() => expect(replacePlayDocument).toHaveBeenCalledTimes(1));
      const url = vi.mocked(replacePlayDocument).mock.calls[0]![0];
      expect(url.pathname).toBe('/g/game');
      expect(Object.fromEntries(url.searchParams)).toEqual({ scenario: 'town', seed: '42', wasmThreads: '1' });
      expect(url.hash).toBe('#scene');
      expect(host.mountGameFrame).not.toHaveBeenCalled();
      expect(recordPlay).not.toHaveBeenCalled();
    } finally {
      window.history.replaceState(null, '', oldLocation);
      vi.unstubAllGlobals();
    }
  });

  it('records a single play when the current game switches to an uncached branch', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const router = createMemoryRouter(
      [{ path: '/g/:gameId', element: <GameMenuProvider>{gameRoute.element}</GameMenuProvider> }],
      { initialEntries: ['/g/game'] },
    );
    render(
      <QueryClientProvider client={client}>
        <App router={router} />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(recordPlay).toHaveBeenCalledOnce());

    let resolveDesign!: (value: object) => void;
    editorApi.getDesignSnapshot.mockImplementationOnce(() => new Promise((resolve) => (resolveDesign = resolve)));
    await act(async () => {
      await router.navigate('/g/game?v=room-branch');
    });
    await waitFor(() => expect(editorApi.getDesignSnapshot).toHaveBeenCalledWith('game', 'room-branch'));
    await act(async () => {
      resolveDesign({ rev: 5, buildId: 'room-build', doc: { schemaVersion: 1, globals: {}, entities: {} } });
    });
    await waitFor(() =>
      expect(host.mountGameFrame).toHaveBeenLastCalledWith(expect.objectContaining({ buildId: 'room-build' })),
    );
    expect(recordPlay).toHaveBeenCalledOnce();
  });

  it('reuses the play ID and waits to start the next branch session until after the threaded reload', async () => {
    const oldLocation = window.location.href;
    const oldState = window.history.state;
    vi.stubGlobal('crossOriginIsolated', false);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const router = createMemoryRouter(
      [{ path: '/g/:gameId', element: <GameMenuProvider>{gameRoute.element}</GameMenuProvider> }],
      { initialEntries: ['/g/game'] },
    );
    const mainBranch = 'b_01K8Z6Y7X8P9Q0R1S2T3V4W5X7';
    const threadedBranch = 'b_01K8Z6Y7X8P9Q0R1S2T3V4W5X8';
    const doc = { schemaVersion: 1, globals: {}, entities: {} };
    editorApi.getDesignSnapshot.mockResolvedValue({ rev: 4, buildId: 'build', branchId: mainBranch, doc });
    try {
      window.history.replaceState(null, '', '/g/game');
      const view = render(
        <QueryClientProvider client={client}>
          <App router={router} />
        </QueryClientProvider>,
      );
      await waitFor(() => expect(recordPlay).toHaveBeenCalledOnce());
      await readyPlayFrame();
      const fetch = vi.fn().mockResolvedValue(Response.json({ accepted: 2, rejected: 0, reasons: [] }));
      vi.stubGlobal('fetch', fetch);
      const startedBranches = () =>
        fetch.mock.calls
          .filter(([url]) => url === '/api/v1/games/game/play-events')
          .flatMap(([, options]) => JSON.parse(options.body).events as Array<{ name: string; branchId: string }>)
          .filter(({ name }) => name === 'session_start')
          .map(({ branchId }) => branchId);
      const id = vi.mocked(recordPlay).mock.calls[0]![2];
      const threaded = {
        rev: 5,
        buildId: 'threaded-build',
        branchId: threadedBranch,
        doc,
        wasmRuntime: { family: 'emscripten', threads: true },
      };
      client.setQueryData(['design', 'game', 'threaded', 'owner', undefined, true, false], { snapshot: threaded });
      editorApi.getDesignSnapshot.mockResolvedValue(threaded);
      window.history.replaceState(null, '', '/g/game?v=threaded');
      await act(async () => {
        await router.navigate('/g/game?v=threaded');
      });
      await waitFor(() => expect(replacePlayDocument).toHaveBeenCalledWith(expect.any(URL), id));
      expect(recordPlay).toHaveBeenCalledOnce();
      view.unmount();
      expect(startedBranches()).toEqual([mainBranch]);

      const entry = '/g/game?v=threaded&wasmThreads=1';
      window.history.replaceState({ ogmWasmPlayId: id }, '', entry);
      vi.stubGlobal('crossOriginIsolated', true);
      const reloaded = renderGame(entry);
      await waitFor(() => expect(recordPlay).toHaveBeenCalledTimes(2));
      expect(vi.mocked(recordPlay).mock.calls[1]![2]).toBe(id);
      expect(window.history.state).not.toHaveProperty('ogmWasmPlayId');
      await waitFor(() =>
        expect(host.mountGameFrame).toHaveBeenLastCalledWith(expect.objectContaining({ buildId: 'threaded-build' })),
      );
      await readyPlayFrame();
      reloaded.unmount();
      expect(startedBranches()).toEqual([mainBranch, threadedBranch]);
    } finally {
      window.history.replaceState(oldState, '', oldLocation);
      vi.unstubAllGlobals();
    }
  });

  it.each([false, true])('mounts a threaded frame only if the opted-in shell is isolated (%s)', async (isolated) => {
    const oldLocation = window.location.href;
    window.history.replaceState(null, '', '/g/game?wasmThreads=1');
    vi.stubGlobal('crossOriginIsolated', isolated);
    editorApi.getDesignSnapshot.mockResolvedValue({
      rev: 4,
      buildId: 'build',
      doc: { schemaVersion: 1, globals: {}, entities: {} },
      wasmRuntime: { family: 'emscripten', threads: true },
    });
    try {
      renderGame('/g/game?wasmThreads=1');
      if (isolated) {
        await waitFor(() =>
          expect(host.mountGameFrame).toHaveBeenCalledWith(expect.objectContaining({ wasmThreads: true })),
        );
      } else {
        expect(await screen.findByText(/isn.t available to play here yet/i)).toBeVisible();
        expect(host.mountGameFrame).not.toHaveBeenCalled();
      }
    } finally {
      window.history.replaceState(null, '', oldLocation);
      vi.unstubAllGlobals();
    }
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
      'ogm.away.player.["owner","game"]',
      JSON.stringify({ buildId: 'build', save: { saveSchemaVersion: 1, data: { restored: true } } }),
    );
    renderGame();
    await readyPlayFrame();
    expect(await screen.findByRole('dialog', { name: 'Paused' })).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Resume' }));

    await waitFor(() => expect(host.controller.menuResume).toHaveBeenCalledOnce());
  });

  it('starts play without restoring another player’s away snapshot', async () => {
    const snapshot = JSON.stringify({ buildId: 'build', save: { saveSchemaVersion: 1, data: { restored: true } } });
    sessionStorage.setItem('ogm.away.player.["owner","game"]', snapshot);
    sessionStorage.setItem('ogm.away.game', snapshot);
    session.userId = 'other';
    renderGame();
    await readyPlayFrame();

    expect(screen.queryByRole('dialog', { name: 'Paused' })).not.toBeInTheDocument();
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

  it('reports host menus to the controller before the pause dialog renders', async () => {
    renderGame();
    await readyPlayFrame();
    const options = host.mountGameFrame.mock.calls.at(-1)![0]!;
    expect(options.isHostMenuOpen!()).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Global menu' }));
    expect(options.isHostMenuOpen!()).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Global menu' }));
    expect(options.isHostMenuOpen!()).toBe(false);

    act(() => {
      options.onPauseRequest!();
      expect(screen.queryByRole('dialog', { name: 'Paused' })).toBeNull();
      expect(options.isHostMenuOpen!()).toBe(true);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
    expect(options.isHostMenuOpen!()).toBe(false);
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
    fireEvent.click(await screen.findByLabelText('Game editor'));
    fireEvent.click(await screen.findByRole('button', { name: 'select' }));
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

  it.each(['main', 'b_side'])('editor actions on %s', { timeout: 15000 }, async (branch) => {
    branchList.value = [{ id: 'b_side', name: 'side' }];
    host.mountGameFrame.mockImplementationOnce(() => host.controller);
    editorApi.getDesignSnapshot.mockResolvedValue({
      rev: 4,
      buildId: 'build',
      doc: { schemaVersion: 1, globals: { 'hero.speed': 4 }, entities: {} },
    });
    editorApi.getBuildDesign.mockResolvedValue({
      rev: 0,
      buildId: 'build',
      doc: { schemaVersion: 1, globals: { 'hero.speed': 1 }, entities: {} },
    });
    renderGame(`/g/game?v=${branch}&mode=edit`);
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
    expect(await screen.findByRole('button', { name: 'Scenes' })).toBeInTheDocument();
    act(() => onState?.({ bridgeState: 'ready', dropped: 0, manifest, editorPanels: { map: { visible: false } } }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Scenes' })).not.toBeInTheDocument());
    const chat = screen.getByRole('button', { name: 'Chat' });
    if (branch === 'main') expect(chat).toBeEnabled();
    else expect(chat).toBeDisabled();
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
    const save = screen.getByRole('button', { name: 'Save as default' });
    if (branch === 'main') {
      fireEvent.click(save);
      await waitFor(() =>
        expect(fallbackAdmission.admitJob).toHaveBeenCalledWith(
          expect.objectContaining({
            branchId: 'main',
            plan: expect.objectContaining({ summary: expect.stringContaining('hero.speed') }),
          }),
        ),
      );
    } else {
      expect(save).toBeDisabled();
      expect(save).toHaveAccessibleDescription('Agent edits are only available on the main version.');
      fireEvent.click(save);
      expect(fallbackAdmission.admitJob).not.toHaveBeenCalled();
    }
    fireEvent.click(screen.getByRole('button', { name: 'Revert' }));
    await waitFor(() =>
      expect(editorApi.postTransaction).toHaveBeenCalledWith(
        'game',
        branch,
        expect.objectContaining({
          commands: [expect.objectContaining({ op: 'reset', control: 'hero.speed' })],
        }),
        undefined,
      ),
    );
  });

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
    expect(screen.getByRole('button', { name: 'Play' })).toBeDisabled();
    await act(async () => resolve([3, 0, 8]));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Play' })).toBeEnabled());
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
    fireEvent.click(container.querySelector<HTMLButtonElement>('.editor-play-button')!);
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
    fireEvent.click(container.querySelector<HTMLButtonElement>('.editor-play-button')!);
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
    expect(container.querySelector<HTMLButtonElement>('.editor-play-button')).toBeDisabled();
    act(() => receive({ phase: 'close', operationId: 'close-1', message: 'restore failed' }));
    await waitFor(() => expect(container.querySelector('.game-screen.is-editing')).toBeVisible());
    const retry = screen.getByRole('button', { name: 'Retry arena close' });
    expect(screen.queryByRole('button', { name: 'Play' })).not.toBeInTheDocument();
    fireEvent.click(retry);
    expect(retry).toBeDisabled();
    expect(host.controller.editorArena).toHaveBeenLastCalledWith({ phase: 'close', layout: [] });
    act(() => applied({ phase: 'close', operationId: 'retry-1' }));
    expect(screen.getByRole('button', { name: 'Play' })).toBeEnabled();
  }, 15000);

  it('waits for arena close before entering ordinary play', async () => {
    let applied!: (result: { phase: 'reset' | 'close'; operationId: string }) => void;
    host.controller.onArenaApplied.mockImplementationOnce((callback) => ((applied = callback), vi.fn()));
    host.controller.editorArena
      .mockReturnValueOnce('edit-1')
      .mockReturnValueOnce('play-1')
      .mockReturnValueOnce('reset-1')
      .mockReturnValueOnce('close-1');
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
    fireEvent.click(container.querySelector<HTMLButtonElement>('.editor-play-button')!);
    fireEvent.click(container.querySelector<HTMLButtonElement>('.editor-play-button')!);
    expect(container.querySelector('.game-screen.is-editing')).toBeVisible();
    expect(container.querySelector<HTMLButtonElement>('.editor-play-button')).toBeDisabled();
    act(() => applied({ phase: 'close', operationId: 'close-1' }));
    await waitFor(() => expect(container.querySelector('.game-screen.is-playing')).toBeVisible());
  }, 15000);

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

  it('renders manifest palette controls only in edit mode', async () => {
    host.mountGameFrame.mockImplementationOnce(() => host.controller);

    renderGame('/g/game?mode=edit');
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
            categories: [{ id: 'actors', label: 'Actors', kind: 'items' }],
            items: [{ prefab: 'skeleton', label: 'Skeleton', category: 'actors', thumbnail: 'art/skeleton.png' }],
          },
          tools: ['select', 'place'],
          gizmos: {},
          playLabel: 'Enter crypt',
          saves: false,
          overrides: { aliases: {}, retired: [] },
        },
      });
    });

    fireEvent.click(await screen.findByLabelText('Game editor'));
    expect(await screen.findByRole('button', { name: 'Skeleton' }, { timeout: 5_000 })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Skeleton' }).querySelector('img')).toHaveAttribute(
      'src',
      'http://127.0.0.1:10000/d/game/build/test-grant/art/skeleton.png',
    );
    expect(screen.getByRole('button', { name: 'Play' })).toBeVisible();
    // Picking a piece keeps the tray open, so a second piece needs no trip back through the editor button (#2345).
    fireEvent.click(screen.getByRole('button', { name: 'Skeleton' }));
    expect(screen.getByLabelText('Game editor').closest('details')).toHaveAttribute('open');
  }, 10_000);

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
      expect(editorApi.getOptionalSaves).toHaveBeenCalledWith('game', { schema: 1, migratesFrom: 0 }, session.userId),
    );
    const save = { saveSchemaVersion: 1, data: { room: 'crypt' } };
    host.controller.onSaveWrite.mock.calls.at(-1)![0](save);

    await waitFor(() =>
      expect(editorApi.putSave).toHaveBeenCalledWith('game', 'auto', save, undefined, {
        branch: 'main',
        buildId: 'build',
        expectedUserId: session.userId,
      }),
    );
  });

  it.each(['player', 'creator'] as const)('pins the release a %s started even after republication', async (role) => {
    session.capability = role;
    const launchRelease = {
      available: true,
      modified: true,
      value: { id: 'launch-release', gameId: 'game', buildId: 'build' },
    };
    editorApi.getOptionalPublished.mockResolvedValue(launchRelease);
    editorApi.getOptionalSaves.mockResolvedValue({ available: true, value: { slots: [] } });
    editorApi.putSave.mockResolvedValue({ revision: 1 });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderGame('/g/game', client);
    await waitFor(() =>
      expect(host.mountGameFrame).toHaveBeenLastCalledWith(expect.objectContaining({ build: 'published' })),
    );
    await readyPlayFrame(undefined, true);
    await waitFor(() => expect(host.controller.onSaveWrite).toHaveBeenCalled());

    editorApi.getOptionalPublished.mockResolvedValue({
      ...launchRelease,
      value: { ...launchRelease.value, id: 'next-release' },
    });
    const mountedFrames = host.mountGameFrame.mock.calls.length;
    if (role === 'creator') {
      await act(async () => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      expect(editorApi.getOptionalPublished).toHaveBeenCalledTimes(2);
    } else {
      await act(async () => client.invalidateQueries({ queryKey: ['design', 'game'] }));
    }
    expect(host.mountGameFrame).toHaveBeenCalledTimes(mountedFrames);

    const save = { saveSchemaVersion: 1, data: { room: 'crypt' } };
    host.controller.onSaveWrite.mock.calls.at(-1)![0](save);
    await waitFor(() =>
      expect(editorApi.putSave).toHaveBeenCalledWith('game', 'auto', save, undefined, {
        branch: 'main',
        buildId: 'build',
        releaseId: 'launch-release',
        expectedUserId: session.userId,
      }),
    );
  });

  it('keeps the mounted game container when returning from edit to play', async () => {
    const { container } = renderGame('/g/game?mode=edit');
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
    const options = host.mountGameFrame.mock.calls.at(-1)![0]!;
    expect(host.controller.setMode).toHaveBeenLastCalledWith('play');
    expect(options.canHandleGamepadStart!()).toBe(false);
    const frame = container.querySelector('.game-frame');
    expect(frame).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Play$/ }));
    await waitFor(() => expect(container.querySelector('.game-screen')).toHaveClass('is-playing'));
    expect(container.querySelector('.game-frame')).toBe(frame);
    expect(options.canHandleGamepadStart!()).toBe(true);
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
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }, { timeout: 10_000 }));
    expect(router.state.location).toMatchObject({ pathname: '/g/game', search: '?mode=edit' });
    await waitFor(() => expect(editorApi.getGame).toHaveBeenCalledWith('game'));
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled(), { timeout: 10_000 });
    expect(screen.getByRole('button', { name: 'Edit' })).toHaveAttribute('aria-busy', 'true');
    expect(music.set.mock.calls.some(([name]) => name === 'loading' || name === 'title')).toBe(false);
    act(() => host.mountGameFrame.mock.calls.at(-1)?.[0]?.onState?.(shown));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull());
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
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }, { timeout: 10_000 }));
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
