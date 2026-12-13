import { Icon } from '../../components/Icon';
import { GlassButton, GlassOrb } from '../../components/glass';
import { applicableOverrideKeys, useEditorBaseline } from '../../features/editor/useEditorBaseline';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Outlet, useLocation, useMatch, useNavigate, useParams, useSearchParams } from 'react-router';

import type { CreateJobRequest, EditorCommand, Entity, ReapplyReport, SceneDoc } from '@ogm/contracts/browser';
import type { ReplayRecord } from '@gm/host';

import type { OgmHost } from '../../app/testHook';
import { useGameMenu, useGameMenuControls } from '../../app/GameMenu';
import { useDock } from '../../features/build-chat/dock';
import { editorAssetDraftKey, stageChatAssets } from '../../features/build-chat/asset-draft';
import { editJobRequest } from '../../features/build-chat/edit';
import { gameJobsQueryKey, myJobsQueryKey } from '../../features/build-chat/jobs';
import {
  getBuildDesign,
  getDesignSnapshot,
  getGame,
  getOptionalPublished,
  getFallbackPalette,
  getEditorPreviews,
  getEditorStage,
  getPreviewDesign,
  getScenerySource,
  postAnalyticsEvent,
  requestDraftGrant,
  NO_BUILD_ID,
  submitReapply,
  type DesignSnapshot,
} from '../../features/editor/api';
import { EditorChrome } from '../../features/editor/EditorChrome';
import { EditorToolRail } from '../../features/editor/EditorToolRail';
import { EDITOR_FOCUS_ZONES } from '../../features/editor/focus';
import { ArenaSurface, setArenaFrameMode, useArena } from '../../features/editor/arena';
import { ReplayViewer } from '../../features/editor/ReplayViewer';
import { defaultSaveInstruction } from '../../features/editor/default-save';
import { captureSavedLook } from '../../features/editor/saved-look';
import { loadSettings } from '../../features/editor/hud/settings';
import { SceneStrip } from '../../features/editor/scenes/SceneStrip';
import { Hd2dPanel, useLightingMenu } from '../../features/editor/hd2d/Hd2dPanel';
import type { Hd2dDoc } from '../../features/editor/hd2d/controls';
import { hd2dSaveRequest } from '../../features/editor/hd2d/save';
import { EditorAssetStrip } from '../../features/editor/library/EditorAssetStrip';
import { fallbackEditRequest, previewEditRequest } from '../../features/editor/fallback-request';
import { GizmoOverlay, type GizmoOverlayHandle } from '../../features/editor/GizmoOverlay';
import { changeInstanceCount } from '../../features/editor/instanceCount';
import {
  hidesHostPause,
  hostOwnsGameAudio,
  mountGameFrame,
  type GameFrameController,
  type GameFrameState,
  type GameLoadMeasurement,
} from '../../features/editor/frame';
import { ReapplyCard } from '../../features/editor/ReapplyCard';
import type { EditorSessionState } from '../../features/editor/session';
import { useEditorSession } from '../../features/editor/use-editor-session';
import { mountSceneryPreview } from '../../features/editor/scenery-preview';
import { resolvePaletteThumbnails } from '../../features/editor/palette-thumbnails';
import { annotateGeneratedPalette } from '../../features/editor/palette-generated';
import { starterPalette } from '../../features/editor/starter-palette';
import { containedStagePoint, mountStagePreview } from '../../features/editor/stage-preview';
import { admitJob } from '../../features/scope-chat/admit';
import { bugContext, registerReportCapture, sendReport, setBugContext } from '../../features/bug-report';
import type { BugCapture, BugReplay, FileBug } from '../../features/game-menu/BugComposer';
import { bugLog } from '../../features/game-menu/bug-log';
import { fileBug as fileBugRequest } from '../../features/game-menu/file-bug';
import { useSession } from '../../lib/api/session';
import { useAdminMe } from '../admin/api';
import { energyRefusalText } from '../../features/energy/api';
import type { SnapPrefs } from '../../features/editor/SnapPrefs';
import {
  createEntityIntent,
  copyEntity,
  createIntent,
  createStableId,
  deleteEntityIntent,
} from '../../features/editor/transactions';
import { api } from '../../lib/api/client';
import { pushToast } from '../../lib/notify/slice';
import { set as setMusic } from '../../lib/sound';
import { MapWorkspace } from '../../features/editor/map/MapWorkspace';
import { useMapNavigation } from '../../features/editor/map/use-map-navigation';
import { DiagnosticsOverlay } from '../../net/diagnostics/DiagnosticsOverlay';
import { RoomLayer } from '../../features/room/RoomLayer';
import { useRoomRuntime } from '../../features/room/useRoomRuntime';
import { useMenuRoomPause } from '../../features/room/useMenuRoomPause';
import { jobBranchName, useBranches } from '../games/useBranches';
import type { GameSummary } from '../games/types';
import { clearRoomGrant, storeRoomGrant } from '../join/grant-store';
import { LoadingLayer } from './LoadingLayer';
import { EditorSaveStatus, GameEditWorkspace } from './EditWorkspace';
import { useEditConversation } from './useEditConversation';
import { gameLoadActivity } from './load-analytics';
import { readAway, useAwayPause, useEarlyAwayHold } from './away-pause';
import { PlatformHud } from './PlatformHud';
import { roomFacts } from './room-facts';
import { recordPlay } from './recordPlay';
import { saveOptions } from './startup-save';
import {
  captureSnapshot,
  deliverSnapshotLink,
  markSnapshotOpen,
  snapshotName,
  snapshotRestoreOptions,
} from './play-snapshot';
import { usePlayTelemetry } from './play-telemetry';
import { useReadyBuild } from './use-ready-build';
import { UpdateIndicator } from './UpdateIndicator';
import { gameExtras, type GameExtraProps } from './extras';
import './game.css';
import './game-prototype.css';
import { useCapability, useCreatorCapability } from '../../lib/api/capability';
import { FocusZone } from '../../lib/input';

const initialFrameState: GameFrameState = { bridgeState: 'connecting', dropped: 0 };

type GameTestState = {
  bridgeState: GameFrameState['bridgeState'];
  headRev: number;
  lastSaveAt?: string;
  saved: string;
  mode: 'play' | 'edit';
  selection: string[];
  dropped: number;
  readOnly: boolean;
  /** The scenarios the running build declares (#1281); `gm look shell --scenario` checks its name against them. */
  scenarios: readonly string[];
};

type TestHost = OgmHost & {
  game?: GameTestState & {
    captureReplay(): Promise<unknown>;
    verifyReplay(replay: ReplayRecord): Promise<unknown>;
  };
};

type PendingModeChange = { frame: GameFrameController };

const LOADING_MUSIC_FADE_S = 1.2;
/* Where the app plays the game's sound, a game that makes none on its first screen still lets the loading music go. */
const SILENT_GAME_MS = 4_000;

export function GameScreen({
  holdingList = false,
  onEntryReady,
}: { holdingList?: boolean; onEntryReady?: (result: 'ready' | 'denied') => void } = {}) {
  const creatorCapability = useCreatorCapability();
  const account = useCapability();
  const queryClient = useQueryClient();
  const { gameId = '' } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const isSlice = searchParams.get('slice') === '1';
  const navigate = useNavigate();
  const location = useLocation();
  const locationKey = location.key;
  const latestLocation = useRef(location);
  latestLocation.current = location;
  const { open: menuOpen, globalOpen, setOpen: setMenuOpen, setMoreHost, setCloseLocked } = useGameMenu();
  const branch = searchParams.get('v')?.trim() || 'main';
  const roomId = searchParams.get('room')?.trim() || undefined;
  /* The play check walks screens from the title, so its reloads must not restore what it just played. */
  const freshStart = searchParams.has('test') && searchParams.has('fresh');
  const scenario = searchParams.get('scenario');
  const seed = searchParams.get('seed');
  const generatedReplaySeed = useRef<number | undefined>(undefined);
  generatedReplaySeed.current ??= crypto.getRandomValues(new Uint32Array(1))[0]!;
  const requestedReplaySeed =
    seed && /^\d{1,10}$/u.test(seed) && Number(seed) <= 0xffff_ffff ? Number(seed) : undefined;
  const replaySeed = requestedReplaySeed ?? generatedReplaySeed.current;
  /* A link to one build (a review's "Play this build") names it here; the frame plays it instead of the branch head. */
  const requestedBuild = searchParams.get('build')?.trim() || undefined;
  /* A named snapshot (#2330) boots with its payload and a scenario run's isolation: no player save in or out. */
  const snapshotId = searchParams.get('snapshot')?.trim() || undefined;
  /** The snapshot this frame fetched for its startup restore; ready without it is not a landed snapshot. */
  const [snapshotLoaded, setSnapshotLoaded] = useState<string>();
  const isGameRoute = useMatch('/g/:gameId') !== null;
  const isGameRouteRef = useRef(isGameRoute);
  isGameRouteRef.current = isGameRoute;
  const isScopeRoute = useMatch('/g/:gameId/assets/scope') !== null;
  const wantsEdit = searchParams.get('mode') === 'edit';
  const gamesOrigin = import.meta.env.VITE_GAMES_ORIGIN ?? 'http://127.0.0.1:10000';
  const { data: session, isPending: sessionPending } = useSession();
  const game = useQuery({
    queryKey: ['game', gameId, session?.user?.id, session?.session?.id],
    queryFn: () => getGame(gameId),
    enabled: gameId !== '',
    // Entry waits for fresh access data even when the last visit left a fresh cache entry.
    refetchOnMount: 'always',
  });
  const me = useAdminMe(Boolean(session));
  const canCreate = creatorCapability && me.data?.capability === 'creator';
  const verified =
    Boolean(session?.user?.id) && !me.isError && me.attested !== false && me.data?.user?.id === session?.user?.id;
  const canEdit = canCreate && verified && game.isFetchedAfterMount && !game.isError && game.data?.canEdit === true;
  const isAdmin =
    canCreate && verified && (me.data?.platformRole === 'admin' || me.data?.platformRole === 'maintainer');
  const canInspect = canEdit || isAdmin || (verified && me.data?.platformRole === 'qa');
  const linkedBuild = canInspect ? requestedBuild : undefined;
  const accessPending =
    Boolean(sessionPending) ||
    (Boolean(session?.user?.id) && account.isPending) ||
    (Boolean(session?.user?.id) &&
      (me.isPending ||
        (!me.isError && me.attested === false) ||
        game.isPending ||
        (!game.isError && !game.isFetchedAfterMount)));
  const accessFailed = (wantsEdit || !isGameRoute) && (game.isError || me.isError || account.isError);
  /* A room peer follows the host into a read-only edit view, so it needs no edit access; set once the room is known. */
  const [roomPeer, setRoomPeer] = useState(false);
  const [frameController, setFrameController] = useState<GameFrameController>();
  const [frameState, setFrameState] = useState(initialFrameState);
  const liveEditAllowed = useRef(false);
  liveEditAllowed.current = canEdit && roomId === undefined && !requestedBuild && !snapshotId && !isSlice;
  const liveEdit = liveEditAllowed.current && frameState.manifest?.capabilities.includes('live-edit') === true;
  const sceneSession = JSON.stringify([session?.user?.id, session?.session?.id]);
  const runScope = JSON.stringify([gameId, branch, scenario, seed, freshStart, sceneSession]);
  const latestRunScope = useRef(runScope);
  latestRunScope.current = runScope;
  const [liveFrameMode, setLiveFrameMode] = useState<{
    frame: GameFrameController;
    scope: string;
    mode: 'edit' | 'play';
  }>();
  const acknowledgedMode =
    liveEdit && liveFrameMode?.frame === frameController && liveFrameMode?.scope === runScope
      ? liveFrameMode.mode
      : undefined;
  const liveEditReady = acknowledgedMode === 'edit';
  const routeMode = canCreate && wantsEdit && (canEdit || roomPeer) ? 'edit' : 'play';
  // Keep the editor and its lease mounted until a same-run history transition has saved and released the hold.
  const mode = (isGameRoute || liveEditReady ? acknowledgedMode : undefined) ?? routeMode;
  const latestRouteMode = useRef(routeMode);
  latestRouteMode.current = routeMode;
  const requestedScene = searchParams.get('scene');
  const editingScene = useRef<{ scope: string; scene: string | null }>(undefined);
  useLayoutEffect(() => {
    if (routeMode === 'edit') editingScene.current = { scope: runScope, scene: requestedScene };
  }, [requestedScene, routeMode, runScope]);
  // History can drop the scene parameter and request Play in the same navigation.
  const openScene =
    routeMode === 'play' && liveEditReady && mode === 'edit' && editingScene.current?.scope === runScope
      ? editingScene.current.scene
      : requestedScene;
  const setMode = useCallback(
    (nextMode: 'play' | 'edit', restoreScene?: string | null) => {
      if (latestRouteMode.current === nextMode) return;
      /* A room starts in its editing phase and the room layer follows the phase, but only an account that can open
         edit mode (as `mode` below decides) may follow it there. `?mode=edit` is a creator page: a player who hosted
         or joined a room was sent to the games list by the router; a creator hosting a game it cannot edit swapped
         `mode=edit` and `mode=play` with the access effect thousands of times (open-games issue 1528, 2026-12-10). */
      if (nextMode === 'edit' && !(canCreate && (canEdit || roomPeer))) return;
      const next = new URLSearchParams(latestLocation.current.search);
      next.set('mode', nextMode);
      if (restoreScene === null) next.delete('scene');
      else if (restoreScene !== undefined) next.set('scene', restoreScene);
      setSearchParams(next, { replace: true });
    },
    [canCreate, canEdit, roomPeer, setSearchParams],
  );
  useEffect(() => {
    if (holdingList || accessFailed) return;
    if (!wantsEdit || !game.data || accessPending || canEdit || roomPeer) return;
    const next = new URLSearchParams(searchParams);
    next.set('mode', 'play');
    setSearchParams(next, { replace: true });
  }, [
    holdingList,
    accessFailed,
    wantsEdit,
    game.data,
    accessPending,
    canEdit,
    roomPeer,
    searchParams,
    setSearchParams,
  ]);
  const loadedGameId = game.data?.id;
  const launchScope = JSON.stringify([gameId, session?.user?.id, session?.session?.id, canInspect]);
  /* The games list already holds this game's art, so the loading screen never waits on the game request. */
  const listedGame = useMemo(() => {
    const role = verified ? me.data?.capability : undefined;
    if (!role) return undefined;
    const key = ['games', session?.user?.id, role];
    const state = queryClient.getQueryState(key);
    if (role === 'player' && (state?.fetchStatus === 'fetching' || state?.status === 'error')) return undefined;
    return queryClient.getQueryData<GameSummary[]>(key)?.find((item) => item.id === gameId);
  }, [queryClient, gameId, verified, me.data?.capability, session?.user?.id]);
  useEffect(() => {
    if (!isGameRoute || mode !== 'play' || loadedGameId !== gameId || !gameId) return;
    const controller = new AbortController();
    void recordPlay(gameId, controller.signal)
      .then(() => queryClient.invalidateQueries({ queryKey: ['games'] }))
      .catch(() => {});
    return () => controller.abort();
  }, [gameId, isGameRoute, loadedGameId, mode, queryClient]);
  const design = useQuery({
    queryKey: [
      'design',
      gameId,
      branch,
      session?.user?.id,
      session?.session?.id,
      canEdit,
      isAdmin || (verified && me.data?.platformRole === 'qa'),
    ],
    queryFn: async () => {
      if (canInspect) return { snapshot: await getDesignSnapshot(gameId, branch), release: undefined };
      const release = await getOptionalPublished(gameId);
      if (!release.available)
        return { snapshot: { ...(await getDesignSnapshot(gameId, 'main')), legacy: true }, release };
      if (!release.modified || !release.value.buildId) throw new Error('not_published');
      return { snapshot: await getBuildDesign(gameId, release.value.buildId), release };
    },
    enabled:
      gameId !== '' &&
      !accessPending &&
      (!!game.data || game.isError) &&
      !!me.data &&
      me.attested !== false &&
      !me.isError,
  });
  const branches = useBranches(gameId === '' || !canEdit ? null : gameId);
  // Games open with the branch id in `v`; job admission only takes the canonical name of the main branch.
  const jobBranch = jobBranchName(branch, branches.data);
  const containerRef = useRef<HTMLDivElement>(null);
  const [stageElement, setStageElement] = useState<HTMLDivElement | null>(null);
  const frameRef = useRef<GameFrameController | undefined>(undefined);
  useEffect(
    () => registerReportCapture(gameId, () => frameRef.current?.captureReport?.() ?? Promise.resolve(undefined)),
    [gameId],
  );
  const awayHold = useRef(false);
  const requestEarlyRoomPause = useRef<() => void>(() => {});
  useEarlyAwayHold(mode === 'play' && !isSlice, roomId === undefined && !snapshotId ? gameId : '', awayHold, () => {
    setMenuOpen(true);
    if (roomId !== undefined) {
      requestEarlyRoomPause.current();
      setCloseLocked(true);
    }
  });
  const gizmoRef = useRef<GizmoOverlayHandle>(null);
  const modeChanging = useRef<PendingModeChange>(undefined);
  const historyPlay = useRef<typeof location | undefined>(undefined);
  const recoveringPlay = useRef(false);
  const [modePending, setModePending] = useState(false);
  const screenMounted = useRef(true);
  useEffect(() => {
    screenMounted.current = true;
    return () => {
      screenMounted.current = false;
    };
  }, []);
  const beginModeChange = useCallback((frame: GameFrameController) => {
    const change = { frame };
    modeChanging.current = change;
    setModePending(true);
    return change;
  }, []);
  const finishModeChange = useCallback((change: PendingModeChange) => {
    if (modeChanging.current !== change) return false;
    modeChanging.current = undefined;
    if (screenMounted.current) setModePending(false);
    return true;
  }, []);
  const entryWasHeld = useRef(holdingList);
  const holdingListRef = useRef(holdingList);
  holdingListRef.current = holdingList;
  const activeSceneSession = useRef(sceneSession);
  activeSceneSession.current = sceneSession;
  const canWriteScene = useCallback(
    () => screenMounted.current && activeSceneSession.current === sceneSession && liveEditAllowed.current,
    [sceneSession],
  );
  const sceneFlush = useRef<{
    frame: GameFrameController;
    scope: string;
    scenes: Map<string, () => Promise<SceneDoc | null | undefined>>;
  }>(undefined);
  const registerSceneFlush = useCallback(
    (flush: (() => Promise<SceneDoc | null | undefined>) | undefined) => {
      if (!flush || !openScene || !frameController || frameRef.current !== frameController) return;
      if (sceneFlush.current?.frame !== frameController || sceneFlush.current.scope !== runScope)
        sceneFlush.current = { frame: frameController, scope: runScope, scenes: new Map() };
      // History can unmount a map before its autosave settles. Keep its flush until this run resumes.
      sceneFlush.current.scenes.delete(openScene);
      sceneFlush.current.scenes.set(openScene, flush);
    },
    [frameController, openScene, runScope],
  );
  const flushLiveScenes = useCallback(async (frame: GameFrameController | undefined) => {
    const registered = sceneFlush.current;
    if (!registered || registered.frame !== frame || registered.scope !== latestRunScope.current) return true;
    for (const flush of [...registered.scenes.values()]) {
      const saved = await flush().catch(() => undefined);
      if (saved === undefined || frameRef.current !== frame || registered.scope !== latestRunScope.current)
        return false;
      if (saved) frame.applyScene?.(saved);
    }
    return true;
  }, []);
  const flushBeforeSceneChange = useCallback(async () => {
    if (modeChanging.current) return false;
    const frame = frameRef.current;
    if (!frame || !sceneFlush.current) return true;
    const change = beginModeChange(frame);
    try {
      const saved = await flushLiveScenes(frame);
      if (modeChanging.current !== change) return false;
      if (saved) return true;
      pushToast('Could not save your changes');
      return false;
    } finally {
      finishModeChange(change);
    }
  }, [beginModeChange, finishModeChange, flushLiveScenes]);
  const [frameAttempt, setFrameAttempt] = useState(0);
  const [audioStartedAttempt, setAudioStartedAttempt] = useState<number | null>(null);
  const skipRestore = useRef(false);
  const menuOpenRef = useRef(menuOpen);
  const editMenuOpen = menuOpen || globalOpen;
  const editMenuOpenRef = useRef(editMenuOpen);
  editMenuOpenRef.current = editMenuOpen;
  const previousMenuOpen = useRef(menuOpen);
  const menuNeedsStart = useRef(false);
  const suppressMenuStart = useRef(false);
  const roomIdRef = useRef(roomId);
  const [editorPlaying, setEditorPlaying] = useState(true);
  const arena = useArena(frameController, gameId, setEditorPlaying, editMenuOpen || !isGameRoute, roomId === undefined);
  const arenaRef = useRef(arena);
  arenaRef.current = arena;
  const arenaModeFrame = useRef<GameFrameController | undefined>(undefined);
  const pendingPlayMode = useRef<{
    frame: GameFrameController | undefined;
    scope: string;
    location: typeof location;
    fromHistory: boolean;
  }>(undefined);
  const pendingRoomPlay = useRef(false);
  const [replayViewerOpen, setReplayViewerOpen] = useState(false);
  menuOpenRef.current = menuOpen;
  useEffect(() => {
    if (!previousMenuOpen.current && menuOpen)
      menuNeedsStart.current = mode === 'play' || (mode === 'edit' && editorPlaying && !liveEdit);
    if (previousMenuOpen.current && !menuOpen) {
      if (
        (mode === 'play' || (mode === 'edit' && editorPlaying && !liveEdit)) &&
        frameState.bridgeState === 'ready' &&
        menuNeedsStart.current &&
        !suppressMenuStart.current
      ) {
        frameRef.current?.menuResume?.();
      }
      menuNeedsStart.current = false;
      suppressMenuStart.current = false;
    }
    previousMenuOpen.current = menuOpen;
  }, [editorPlaying, frameState.bridgeState, liveEdit, menuOpen, mode]);
  roomIdRef.current = roomId;
  const [canvasOptions, setCanvasOptions] = useState<{ prefab?: string; snap: SnapPrefs }>();
  const [picksQuery, setPicksQuery] = useState<string | null>(null);
  const [pickedPrefab, setPickedPrefab] = useState<string>();
  const map = useMapNavigation(gameId);
  const [scenesForGame, setScenesForGame] = useState<string>();
  const reportSceneAvailability = useCallback(
    (available: boolean) => setScenesForGame(available ? gameId : undefined),
    [gameId],
  );
  const [editorPanelTool, setEditorPanelTool] = useState<string>();
  const { jobs, ...conversation } = useEditConversation(
    gameId,
    jobBranch,
    canEdit,
    (canEdit || isAdmin) && me.data?.platformRole !== 'qa',
  );
  useEffect(() => {
    setEditorPlaying(true);
    setEditorPanelTool(undefined);
    openScenes(false);
  }, [gameId, mode]);
  useEffect(() => setPicksQuery(null), [gameId, branch, mode, isGameRoute]);
  useEffect(() => setPickedPrefab(undefined), [gameId, branch, mode]);
  const fallbackInFlight = useRef(false);
  const [adopted, setAdopted] = useState<{ gameId: string; branch: string; snapshot: DesignSnapshot }>();
  const [pendingBuild, setPendingBuild] = useState<{ snapshot: DesignSnapshot; report: ReapplyReport }>();
  const [publishedBuildId, setPublishedBuildId] = useState<string>();
  const [lastSaveAt, setLastSaveAt] = useState<string>();
  /* Outlives the watcher overlay (unmounted while playing); a new frame starts its game on the default follow camera. */
  const [watcherCamera, setWatcherCamera] = useState<'follow' | 'free'>('follow');
  const activeSnapshot =
    canEdit && adopted?.gameId === gameId && adopted.branch === branch ? adopted.snapshot : design.data?.snapshot;
  const mountedSnapshot = useRef<{ scope: string; attempt: number; snapshot: DesignSnapshot }>(undefined);
  // Same-build revisions reach the live editor through its refresh and transaction stream.
  const frameSnapshot =
    liveEdit &&
    mountedSnapshot.current?.scope === runScope &&
    mountedSnapshot.current.attempt === frameAttempt &&
    mountedSnapshot.current.snapshot.buildId === activeSnapshot?.buildId
      ? mountedSnapshot.current.snapshot
      : activeSnapshot;
  const updateGate = useRef({ scope: launchScope, opened: false });
  if (updateGate.current.scope !== launchScope) updateGate.current = { scope: launchScope, opened: false };
  if (activeSnapshot && !accessPending && (canInspect || !design.isFetching)) updateGate.current.opened = true;
  // A slice link promises one build. Never silently substitute the published build for a player.
  const unavailableSliceBuild =
    isSlice &&
    !canInspect &&
    requestedBuild !== undefined &&
    activeSnapshot !== undefined &&
    activeSnapshot.buildId !== requestedBuild;
  const noBuild = activeSnapshot?.buildId === NO_BUILD_ID;
  const designLoadFailed = design.isError && activeSnapshot === undefined;
  const otherBuild =
    linkedBuild !== undefined && activeSnapshot !== undefined && linkedBuild !== activeSnapshot.buildId;
  const linkedDesign = useQuery({
    queryKey: ['build-design', gameId, linkedBuild],
    queryFn: () => getBuildDesign(gameId, linkedBuild!),
    enabled: gameId !== '' && otherBuild,
    retry: false,
  });
  const linkedSnapshot = otherBuild ? linkedDesign.data : undefined;
  /* The build the frame runs: saves, away state, extras and thumbnails belong to it, not to the branch head. */
  const runningBuildId = linkedSnapshot?.buildId ?? activeSnapshot?.buildId;
  const hasDeclaredEditorPanels = !!frameState.manifest?.editorPanels?.length;
  const shippedDesign = useQuery({
    queryKey: ['build-design', gameId, runningBuildId],
    queryFn: () => getBuildDesign(gameId, runningBuildId!),
    enabled:
      mode === 'edit' && hasDeclaredEditorPanels && gameId !== '' && !!runningBuildId && runningBuildId !== NO_BUILD_ID,
    retry: false,
  });
  const previews = useQuery({
    queryKey: ['editor-previews', gameId],
    queryFn: () => getEditorPreviews(gameId),
    enabled: gameId !== '' && noBuild,
    refetchInterval: 5_000,
    retry: false,
  });
  const candidatePreview = noBuild
    ? previews.data?.previews.find((preview) => preview.branchId === jobBranch)
    : undefined;
  const previewDesign = useQuery({
    queryKey: ['preview-design', gameId, candidatePreview?.buildId],
    queryFn: () => getPreviewDesign(gameId, candidatePreview!.ticket, candidatePreview!.buildId),
    enabled: candidatePreview !== undefined,
    retry: false,
  });
  const waitingForPreview =
    noBuild && (previews.isPending || (candidatePreview !== undefined && previewDesign.isPending));
  const activePreview = candidatePreview && previewDesign.data ? candidatePreview : undefined;
  useLayoutEffect(() => {
    setFrameState(initialFrameState);
    setAudioStartedAttempt(null);
  }, [gameId, branch, frameSnapshot, linkedSnapshot, activePreview?.accessId, frameAttempt]);
  /*
   * Retry once if the entry module, assets, or first-frame observer stalled on a busy host.
   */
  const [autoRetried, setAutoRetried] = useState(false);
  const autoRetrying =
    ['ready-timeout', 'first-frame-stalled', 'load-stalled'].includes(frameState.errorCode ?? '') && !autoRetried;
  useEffect(() => {
    if (!autoRetrying) return;
    setAutoRetried(true);
    setFrameAttempt((attempt) => attempt + 1);
  }, [autoRetrying]);
  const stage = useQuery({
    queryKey: ['editor-stage', gameId, jobBranch],
    queryFn: () => getEditorStage(gameId, jobBranch),
    enabled: gameId !== '' && noBuild && !waitingForPreview && !activePreview,
    refetchInterval: 60_000,
    retry: false,
  });
  const waitingForStage = noBuild && !waitingForPreview && !activePreview && stage.isPending;
  const hasPaletteAssetIds = !!frameState.manifest?.palette?.items.some((item) => typeof item.assetId === 'string');
  const hasSceneryPrefabs = !!frameState.manifest?.palette?.items.some((item) => item.prefab.startsWith('scenery:'));
  const paletteBuildId =
    hasPaletteAssetIds || hasSceneryPrefabs
      ? (activePreview?.buildId ?? (!noBuild ? activeSnapshot?.buildId : undefined))
      : undefined;
  const scenerySource = useQuery({
    queryKey: ['scenery-source', gameId, jobBranch, paletteBuildId],
    queryFn: () =>
      paletteBuildId ? getScenerySource(gameId, jobBranch, paletteBuildId) : getScenerySource(gameId, jobBranch),
    enabled:
      gameId !== '' &&
      ((noBuild && !waitingForPreview && !waitingForStage && !activePreview) ||
        (mode === 'edit' && (!!frameState.manifest?.capabilities.includes('scenery') || hasPaletteAssetIds))),
    retry: false,
    refetchInterval: noBuild && !activePreview ? 5_000 : false,
  });
  const hasScenery =
    (scenerySource.data?.scene.items.length ?? 0) > 0 ||
    (scenerySource.data?.scene.terrain.length ?? 0) > 0 ||
    Object.values(activeSnapshot?.doc.entities ?? {}).some((entity) => entity.prefab.startsWith('scenery:'));
  const stageAt = Date.parse(stage.data?.stage?.at ?? '');
  const sceneryAt = Date.parse(scenerySource.data?.updatedAt ?? '');
  const newerScenery =
    hasScenery && (!Number.isFinite(stageAt) || (Number.isFinite(sceneryAt) && sceneryAt >= stageAt));
  const waitingForScenery =
    noBuild &&
    !waitingForPreview &&
    !waitingForStage &&
    !activePreview &&
    stage.data?.stage?.kind === 'image' &&
    scenerySource.isPending;
  const activeStage =
    noBuild && !activePreview && !waitingForScenery && !(newerScenery && stage.data?.stage?.kind === 'image')
      ? (stage.data?.stage ?? undefined)
      : undefined;
  const requestOnlySnapshot = useMemo(
    () =>
      activePreview && previewDesign.data
        ? { ...previewDesign.data, buildId: NO_BUILD_ID }
        : noBuild
          ? activeSnapshot
          : undefined,
    [activePreview?.buildId, previewDesign.data, noBuild, activeSnapshot],
  );
  const previewSource = noBuild && !activePreview && !activeStage ? scenerySource.data : undefined;
  const previewSourceError = noBuild && !activePreview && !activeStage && scenerySource.isError;
  const build =
    (!canInspect && !('legacy' in (design.data?.snapshot ?? {})) && design.data?.snapshot.buildId === runningBuildId) ||
    (publishedBuildId !== undefined && publishedBuildId === runningBuildId)
      ? 'published'
      : 'draft';
  const needsGrant =
    build === 'draft' || game.data?.visibility === 'private' || account.data?.requireGameGrants !== false;
  const draftGrant = useQuery({
    queryKey: ['draft-grant', gameId, runningBuildId],
    queryFn: () => requestDraftGrant(gameId, runningBuildId!),
    enabled:
      !!gameId &&
      !!runningBuildId &&
      runningBuildId !== NO_BUILD_ID &&
      needsGrant &&
      (!activePreview || !!linkedSnapshot) &&
      (!activeStage || !!linkedSnapshot),
    retry: false,
    staleTime: 60_000,
    refetchInterval: 60_000,
    refetchIntervalInBackground: true,
  });
  const grantKey = `${gameId}:${runningBuildId ?? ''}:${frameAttempt}:${needsGrant}`;
  const mountedGrant = useRef<{ key: string; token?: string }>({ key: grantKey });
  if (mountedGrant.current.key !== grantKey) mountedGrant.current = { key: grantKey };
  if (draftGrant.data?.grant) mountedGrant.current.token = draftGrant.data.grant;
  const frameGrant = mountedGrant.current.token;
  const grantError = draftGrant.isError && !frameRef.current;
  const nativePalette = frameState.manifest?.palette;
  const nativePaletteEmpty = nativePalette !== undefined && nativePalette.items.length === 0;
  const fallback = useQuery({
    queryKey: ['editor-fallback', gameId],
    queryFn: () => getFallbackPalette(gameId),
    enabled: gameId !== '' && mode === 'edit' && nativePalette !== undefined,
    retry: false,
  });
  const fallbackActive = nativePaletteEmpty && fallback.isSuccess && (noBuild || jobBranch === 'main');
  const fallbackPalette = useMemo(() => {
    const base = fallback.data?.palette.items.length ? fallback.data.palette : starterPalette;
    const panels = (nativePalette?.categories ?? []).filter(
      (category) => category.kind === 'panel' && !base.categories.some((candidate) => candidate.id === category.id),
    );
    return panels.length ? { ...base, categories: [...base.categories, ...panels] } : base;
  }, [fallback.data, nativePalette]);
  const sideBranch =
    branches.data?.some(({ id, name }) => (id === branch || name === branch) && name !== 'main') === true;
  const sidePreview = noBuild && sideBranch && !fallbackActive && !activeStage;
  const requestOnly = fallbackActive || (noBuild && !sidePreview);
  const editorManifest = useMemo(() => {
    if (!frameState.manifest) return undefined;
    const native = frameState.manifest;
    const manifest = fallbackActive
      ? { ...native, palette: fallbackPalette }
      : native.palette
        ? { ...native, palette: annotateGeneratedPalette(native.palette, fallback.data?.palette) }
        : native;
    const buildId = activePreview?.accessId ?? runningBuildId;
    if (mode !== 'edit' || fallbackActive || !buildId || (noBuild && !activePreview)) return manifest;
    return resolvePaletteThumbnails(
      manifest,
      gamesOrigin,
      gameId,
      buildId,
      !!activePreview,
      needsGrant ? frameGrant : undefined,
    );
  }, [
    frameState.manifest,
    fallbackActive,
    fallbackPalette,
    fallback.data,
    activePreview,
    runningBuildId,
    build,
    needsGrant,
    frameGrant,
    noBuild,
    gamesOrigin,
    gameId,
    mode,
  ]);
  const submitEditRequest = useCallback(
    /** `onDone` hears whether the job was admitted. */
    (request: CreateJobRequest, onDone?: (sent: boolean) => void) => {
      if (request.branchId !== 'main') {
        pushToast('Changes to this version stay in the preview.');
        onDone?.(false);
        return;
      }
      if (fallbackInFlight.current) {
        onDone?.(false);
        return;
      }
      fallbackInFlight.current = true;
      void admitJob(request)
        .then((result) => {
          if (result.kind === 'refused') {
            pushToast(
              energyRefusalText(result.window, result.resetsAt, result.reason) ?? 'The build could not be started.',
            );
            onDone?.(false);
            return;
          }
          onDone?.(true);
          void queryClient.invalidateQueries({ queryKey: gameJobsQueryKey(gameId) });
          void queryClient.invalidateQueries({ queryKey: myJobsQueryKey });
        })
        .catch(() => {
          pushToast('The build could not be started.');
          onDone?.(false);
        })
        .finally(() => {
          fallbackInFlight.current = false;
        });
    },
    [gameId, queryClient],
  );
  const requestLight = useCallback(
    (preset: 'warm-forest' | 'night' | 'cave') => {
      submitEditRequest(
        editJobRequest(
          { gameId, branchId: jobBranch },
          `Set the scene lighting to ${preset}.`,
          'now',
          `edit:${crypto.randomUUID()}`,
        ),
      );
    },
    [gameId, jobBranch, submitEditRequest],
  );
  const saveLighting = useCallback(
    (doc: Hd2dDoc, defaults?: string) =>
      new Promise<boolean>((resolve) => {
        let request: CreateJobRequest;
        try {
          request = hd2dSaveRequest(
            { gameId, branchId: jobBranch },
            // The live frame runs a scenario. Saved Map documents are edited outside that frame.
            { scene: scenario ?? undefined, doc, defaults },
            `edit:${crypto.randomUUID()}`,
          );
        } catch {
          pushToast('This lighting is too large to save.');
          resolve(false);
          return;
        }
        submitEditRequest(request, resolve);
      }),
    [gameId, jobBranch, scenario, submitEditRequest],
  );
  const requestFallbackPlacement = useCallback(
    (prefab: string, point: { x: number; y: number }, path?: Array<{ x: number; y: number }>) => {
      if (activeStage) {
        const media = containerRef.current?.querySelector('img, video');
        if (!(media instanceof HTMLImageElement || media instanceof HTMLVideoElement)) return;
        const width = media instanceof HTMLImageElement ? media.naturalWidth : media.videoWidth;
        const height = media instanceof HTMLImageElement ? media.naturalHeight : media.videoHeight;
        const rect = media.getBoundingClientRect();
        const mapped = containedStagePoint(point, rect.width, rect.height, width, height);
        if (!mapped) return;
        point = mapped;
      }
      const palette = fallbackActive ? fallbackPalette : frameState.manifest?.palette;
      const item = palette?.items.find((candidate) => candidate.prefab === prefab);
      if (!item || fallbackInFlight.current) return;
      try {
        const target = { gameId, branchId: jobBranch };
        const key = `edit:${crypto.randomUUID()}`;
        if (path && path.length > 1 && !activeStage) {
          const count = Math.min(path.length, 60);
          const points = Array.from({ length: count }, (_, i) => {
            const point = path[Math.round((i * (path.length - 1)) / (count - 1))]!;
            return [Number(point.x.toFixed(3)), Number(point.y.toFixed(3))];
          });
          submitEditRequest(
            editJobRequest(
              target,
              `Draw ${JSON.stringify(item.label).slice(0, 300)} (${JSON.stringify(prefab).slice(0, 500)}) along normalized preview coordinates ${JSON.stringify(points)}.`,
              'now',
              key,
            ),
          );
          return;
        }
        const request =
          fallbackActive && !prefab.startsWith('scope:') && !prefab.startsWith('scenery-band:')
            ? fallbackEditRequest(target, { assetId: prefab, name: item.label, ...point }, key)
            : previewEditRequest(target, { prefab, name: item.label, ...point }, key);
        submitEditRequest(request);
      } catch {
        pushToast('The build could not be started.');
      }
    },
    [activeStage, fallbackPalette, fallbackActive, frameState.manifest, gameId, jobBranch, submitEditRequest],
  );
  const activateRoom = useCallback(
    (created: Parameters<typeof storeRoomGrant>[0]) => {
      storeRoomGrant(created);
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current);
          next.set('v', created.pin.branchId);
          next.set('room', created.roomId);
          return next;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );
  const room = useRoomRuntime({
    frame: frameController,
    roomId,
    testMode: searchParams.has('test'),
    gameId,
    branchId: branch,
    buildId: runningBuildId,
    authorityMode: frameState.manifest?.net?.authority,
    activateRoom,
    cancelRoom: () => {
      clearRoomGrant();
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current);
          next.delete('room');
          return next;
        },
        { replace: true },
      );
    },
  });
  useEffect(() => setRoomPeer(room.snapshot?.role === 'peer'), [room.snapshot?.role]);
  const roomSessionRef = useRef(room.session);
  roomSessionRef.current = room.session;
  /* Leaving a room for the title remounts only once the URL has dropped the room, so the new game is a solo one. */
  const reloadWhenSolo = useRef(false);
  useEffect(() => {
    if (!reloadWhenSolo.current || roomId !== undefined) return;
    reloadWhenSolo.current = false;
    setFrameAttempt((attempt) => attempt + 1);
  }, [roomId]);
  /* Back with no handler in the game: leave any room cleanly, then reload the game at its title. */
  const returnToRoot = useCallback(async () => {
    if (roomIdRef.current !== undefined) {
      try {
        await roomSessionRef.current?.leave();
      } catch {
        pushToast('Could not close room cleanly');
      }
      clearRoomGrant();
      reloadWhenSolo.current = true;
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current);
          next.delete('room');
          return next;
        },
        { replace: true },
      );
      return;
    }
    setFrameAttempt((attempt) => attempt + 1);
  }, [setSearchParams]);
  const returnToRootRef = useRef(returnToRoot);
  returnToRootRef.current = returnToRoot;
  const wasMatchPaused = useRef(false);
  useEffect(() => {
    const paused = room.snapshot?.matchPause !== undefined;
    if (wasMatchPaused.current && !paused && !awayHold.current) setMenuOpen(false);
    wasMatchPaused.current = paused;
  }, [room.snapshot?.matchPause, setMenuOpen]);
  const requestRoomPause = useMenuRoomPause({ menuOpen: menuOpen || globalOpen, mode, roomId, room });
  requestEarlyRoomPause.current = () => requestRoomPause(true);
  useEffect(() => {
    if (roomId !== undefined && awayHold.current && frameState.bridgeState === 'ready') frameController?.pause();
  }, [frameController, frameState.bridgeState, roomId]);
  const reportGameLoad = useCallback(
    (measurement: GameLoadMeasurement, result: 'ok' | 'fail') => {
      void postAnalyticsEvent(gameLoadActivity(gameId, measurement, result)).catch(() => undefined);
    },
    [gameId],
  );

  useEffect(() => {
    setPendingBuild(undefined);
    setLastSaveAt(undefined);
  }, [branch, gameId]);

  useReadyBuild({ gameId, branch, jobBranch, activeSnapshot, jobs: jobs.data?.jobs, setAdopted, setPendingBuild });

  useEffect(() => {
    const container = containerRef.current;
    if (container === null || frameSnapshot === undefined || gameId === '') return;
    if (unavailableSliceBuild) {
      setFrameState({ bridgeState: 'error', dropped: 0 });
      return;
    }
    if (otherBuild && linkedDesign.isError) {
      setFrameState({ bridgeState: 'error', dropped: 0 });
      return;
    }
    if (otherBuild && linkedSnapshot === undefined) return;
    const snapshot = linkedSnapshot ?? frameSnapshot;
    /* A linked build plays as it was built: no request-only preview, stage or scenery stands in for it. */
    const framePreview = linkedSnapshot ? undefined : activePreview;
    const frameStage = linkedSnapshot ? undefined : activeStage;
    if (needsGrant && !framePreview && !frameStage && snapshot.buildId !== NO_BUILD_ID) {
      if (grantError) setFrameState({ bridgeState: 'error', dropped: 0 });
      if (!frameGrant) return;
    }
    if (!linkedSnapshot) {
      if (waitingForPreview) return;
      if (waitingForStage) return;
      if (waitingForScenery) return;
      if (framePreview && !previewDesign.data) return;
      if (snapshot.buildId === NO_BUILD_ID && !framePreview && !frameStage && previewSource === undefined) {
        if (previewSourceError) setFrameState({ bridgeState: 'error', dropped: 0 });
        return;
      }
    }
    setFrameState(initialFrameState);
    recoveringPlay.current = false;
    const restoreOnStart =
      mode === 'play' &&
      !isSlice &&
      snapshotId === undefined &&
      roomId === undefined &&
      !framePreview &&
      !skipRestore.current &&
      !freshStart;
    /* Restart from the pause menu plays the build from its start, not the snapshot again. */
    const openSnapshot =
      mode === 'play' && !isSlice && roomId === undefined && !framePreview && !skipRestore.current
        ? snapshotId
        : undefined;
    const away = restoreOnStart ? readAway(gameId, snapshot.buildId) : undefined;
    if (away) {
      awayHold.current = true;
      setMenuOpen(true);
    }
    skipRestore.current = false;
    let controller: GameFrameController;
    try {
      const recordReplay = mode === 'play' && !isSlice && roomId === undefined && !framePreview;
      const enableReplay = mode === 'edit' && !isSlice && roomId === undefined && !framePreview;
      controller = frameStage
        ? mountStagePreview(container, frameStage, setFrameState)
        : snapshot.buildId === NO_BUILD_ID && !framePreview
          ? mountSceneryPreview(container, previewSource!, snapshot.doc, setFrameState)
          : mountGameFrame({
              hostBack: true,
              /* The play HUD shows the run-start sheet; the editor has no HUD to answer it. */
              runOptions: mode === 'play',
              container,
              gamesOrigin,
              gameId,
              buildId: framePreview?.accessId ?? snapshot.buildId,
              ...(framePreview ? { preview: true } : {}),
              ...(needsGrant && !framePreview && frameGrant ? { draftGrant: frameGrant } : {}),
              mode: mode === 'edit' ? 'play' : mode,
              allowLiveEdit: () => liveEditAllowed.current,
              onLiveEditError: () => pushToast('Could not update the running game'),
              onLiveEditUnrecoverable: (recoveryMode) => {
                if (recoveryMode === 'play') {
                  recoveringPlay.current = true;
                  setLiveFrameMode({ frame: controller, scope: runScope, mode: 'play' });
                  setMode('play');
                }
                setFrameAttempt((attempt) => attempt + 1);
              },
              ...(recordReplay || enableReplay ? { replay: { seed: replaySeed } } : {}),
              gateEntryAudio: holdingListRef.current || entryWasHeld.current,
              ...(scenario === null && seed === null && !recordReplay && !enableReplay
                ? {}
                : {
                    params: {
                      ...(scenario === null ? {} : { scenario }),
                      ...(recordReplay || enableReplay ? { seed: String(replaySeed) } : seed === null ? {} : { seed }),
                    },
                  }),
              ...(restoreOnStart
                ? saveOptions(gameId, roomIdRef, menuOpenRef, away, awayHold, reportRestoreError)
                : openSnapshot !== undefined
                  ? snapshotRestoreOptions(
                      gameId,
                      openSnapshot,
                      () => !menuOpenRef.current && document.visibilityState !== 'hidden',
                      () => setSnapshotLoaded(openSnapshot),
                    )
                  : {}),
              design: framePreview ? previewDesign.data! : snapshot,
              build,
              onState: setFrameState,
              onSaveWrite: () => setLastSaveAt(new Date().toISOString()),
              onFault: reportFault,
              onPauseRequest: () => setMenuOpen(true),
              onRootRequest: () => void returnToRootRef.current(),
              onRoomMessage: room.handleGameMessage,
              onLoadDone: (measurement) => reportGameLoad(measurement, 'ok'),
              onLoadStalled: (measurement) => reportGameLoad(measurement, 'fail'),
              onAudioStart: () => setAudioStartedAttempt(frameAttempt),
            });
    } catch {
      setFrameState({ bridgeState: 'error', dropped: 0 });
      return;
    }
    if (mode === 'edit') controller.setEditorMusicMuted?.(true, loadSettings());
    frameRef.current = controller;
    mountedSnapshot.current = { scope: runScope, attempt: frameAttempt, snapshot };
    const reportBuildId = framePreview?.buildId ?? snapshot.buildId;
    setBugContext({ gameId, buildHash: reportBuildId });
    setFrameController(controller);
    setWatcherCamera('follow');
    return () => {
      controller.dispose();
      const change = modeChanging.current;
      if (change?.frame === controller) finishModeChange(change);
      const context = bugContext();
      if (context.gameId === gameId && context.buildHash === reportBuildId) setBugContext({});
      if (frameRef.current === controller) frameRef.current = undefined;
      if (sceneFlush.current?.frame === controller) sceneFlush.current = undefined;
      setFrameController((current) => (current === controller ? undefined : current));
    };
  }, [
    frameSnapshot,
    unavailableSliceBuild,
    isSlice,
    accessPending,
    branch,
    build,
    needsGrant,
    frameAttempt,
    finishModeChange,
    runScope,
    freshStart,
    gameId,
    gamesOrigin,
    scenario,
    seed,
    snapshotId,
    reportGameLoad,
    room.handleGameMessage,
    previewSource,
    previewSourceError,
    waitingForPreview,
    waitingForStage,
    waitingForScenery,
    activeStage,
    activePreview?.buildId,
    activePreview?.accessId,
    previewDesign.data,
    otherBuild,
    linkedDesign.isError,
    linkedSnapshot,
    frameGrant,
    grantError,
  ]);

  /*
   * Loading music (#1668): the game's own loading track, or the title music, plays while the game loads. Where the app
   * plays the game's sound (iPhone, iPad) it crossfades into the game's first sound; elsewhere, or when the game stays
   * silent, it fades out once the game is on screen.
   */
  const loadingMusicUrl = (game.data ?? listedGame)?.loadingMusicUrl ?? null;
  const gameShown = frameState.load?.done === true && frameState.firstFrame === true;
  const gameAudioStarted = audioStartedAttempt === frameAttempt;
  useEffect(() => {
    if (
      holdingList ||
      !entryWasHeld.current ||
      !frameController ||
      !(gameShown || (noBuild && !activeStage && frameState.bridgeState === 'ready'))
    )
      return;
    entryWasHeld.current = false;
    frameController.releaseEntryAudio?.();
  }, [holdingList, frameController, gameShown, noBuild, activeStage, frameState.bridgeState]);
  useEffect(() => {
    if (holdingList) return;
    if (wantsEdit && (accessPending || accessFailed)) return;
    if (mode === 'edit') {
      setMusic('editor', LOADING_MUSIC_FADE_S);
      return;
    }
    if (frameState.bridgeState === 'error' || gameAudioStarted) {
      setMusic('off', LOADING_MUSIC_FADE_S);
      return;
    }
    if (!gameShown) {
      setMusic('loading', LOADING_MUSIC_FADE_S, loadingMusicUrl);
      return;
    }
    const timer = setTimeout(() => setMusic('off', LOADING_MUSIC_FADE_S), hostOwnsGameAudio() ? SILENT_GAME_MS : 0);
    return () => clearTimeout(timer);
  }, [
    holdingList,
    wantsEdit,
    accessPending,
    accessFailed,
    mode,
    frameState.bridgeState,
    gameAudioStarted,
    gameShown,
    loadingMusicUrl,
  ]);
  useEffect(() => () => setMusic('off'), []);

  useEffect(() => {
    if (mode !== 'edit' || !frameController) return;
    // Keep game effects audible while the editor soundtrack owns the music bus.
    frameController.setEditorMusicMuted?.(true, loadSettings());
    return () => frameController.setEditorMusicMuted?.(false, loadSettings());
  }, [frameController, mode]);

  const arenaMenuHeld = arena.playing && editMenuOpen && roomId === undefined;
  useEffect(() => {
    if (liveEdit) {
      if (!frameController) return;
      if (arena.active) {
        arenaModeFrame.current = frameController;
        setArenaFrameMode(frameController, arena.playing && isGameRoute && !arenaMenuHeld ? 'play' : 'edit');
      } else if (arenaModeFrame.current === frameController) {
        arenaModeFrame.current = undefined;
        setArenaFrameMode(frameController, mode);
      }
      return;
    }
    arenaModeFrame.current = undefined;
    frameController?.setMode(mode === 'edit' && editorPlaying && isGameRoute && !arenaMenuHeld ? 'play' : mode);
  }, [frameController, mode, editorPlaying, isGameRoute, liveEdit, arena.active, arena.playing, arenaMenuHeld]);

  const resumeEditorFrame = useCallback((frame: GameFrameController) => {
    frame.resume();
    if (
      isGameRouteRef.current &&
      !editMenuOpenRef.current &&
      roomIdRef.current === undefined &&
      frameRef.current === frame &&
      arenaRef.current.playing
    )
      frame.focusGame?.();
  }, []);

  useEffect(() => {
    if (mode !== 'edit' || isGameRoute || !frameController || roomId !== undefined) return;
    frameController.pause();
    return () => {
      if (!editMenuOpenRef.current && !awayHold.current) resumeEditorFrame(frameController);
    };
  }, [frameController, isGameRoute, mode, roomId, resumeEditorFrame]);

  // Both editor menus pause a solo game; a room pauses through the match instead.
  useEffect(() => {
    if (mode !== 'edit' || !editMenuOpen || !frameController || roomId !== undefined) return;
    frameController.pause();
    return () => {
      if (isGameRouteRef.current && !awayHold.current) resumeEditorFrame(frameController);
    };
  }, [frameController, editMenuOpen, mode, roomId, resumeEditorFrame]);

  useEffect(() => {
    if (mode !== 'play' || !globalOpen || !frameController || roomId !== undefined) return;
    frameController.pause();
    return () => {
      if (!menuOpenRef.current && !awayHold.current) frameController.resume();
    };
  }, [frameController, globalOpen, mode, roomId]);

  useEffect(() => {
    if (mode !== 'edit' || room.snapshot?.role !== 'peer' || room.snapshot.phase !== 'editing') return;
    frameController?.camera(watcherCamera);
  }, [frameController, mode, room.snapshot?.phase, room.snapshot?.role, watcherCamera]);

  const awaitingLiveEditCapability =
    liveEditAllowed.current && !designLoadFailed && !noBuild && frameState.bridgeState === 'connecting';
  const editReady = !awaitingLiveEditCapability && (!liveEdit || liveEditReady);
  const { sessionStore, sessionView, editStartup } = useEditorSession({
    gameId,
    branch,
    mode: editReady ? mode : 'play',
    role: room.snapshot?.role,
    /* A linked build is shown read-only: no branch lease, so the head design never replaces it in the frame. */
    activeSnapshot: otherBuild ? undefined : frameSnapshot,
    requestOnlySnapshot: otherBuild ? linkedSnapshot : requestOnlySnapshot,
    previewOnly: otherBuild ? false : sidePreview,
    refreshOnOpen: liveEdit,
    source: otherBuild ? undefined : previewSource,
    frameRef,
    setAdopted,
  });

  const propertyBaseline = useEditorBaseline(
    gameId,
    branch,
    sessionView?.headRev,
    mode === 'edit' && hasDeclaredEditorPanels && !!sessionView && !sessionView.ephemeral && !sessionView.readOnly,
  );
  const baselineReady =
    !!sessionView &&
    (!hasDeclaredEditorPanels ||
      sessionView.ephemeral ||
      sessionView.readOnly ||
      propertyBaseline.data?.rev === sessionView.headRev);

  const testState: GameTestState = {
    bridgeState: frameState.bridgeState,
    headRev: room.snapshot?.lastRev ?? sessionView?.headRev ?? activeSnapshot?.rev ?? 0,
    lastSaveAt,
    saved: sessionView?.saved ?? 'saved',
    mode,
    selection: sessionView?.selection ?? [],
    dropped: frameState.dropped,
    readOnly: sessionView?.readOnly ?? false,
    scenarios: frameState.manifest?.scenarios ?? [],
  };
  const testStateRef = useRef(testState);
  testStateRef.current = testState;
  useEffect(() => {
    if (!searchParams.has('test') || window.__ogmHost === undefined) return;
    const host = window.__ogmHost as TestHost;
    Object.defineProperty(host, 'game', {
      configurable: true,
      get: () => ({
        ...testStateRef.current,
        captureReplay: () => frameRef.current?.captureReplay?.() ?? Promise.resolve(undefined),
        verifyReplay: (replay: ReplayRecord) =>
          frameRef.current?.verifyReplay?.(replay) ?? Promise.reject(new Error('game frame does not support replay')),
      }),
    });
    return () => {
      delete host.game;
    };
  }, [searchParams]);

  const leavingRoom = useRef<symbol | undefined>(undefined);
  const [roomLeaving, setRoomLeaving] = useState(false);
  const isCanvasEditPending = useRef<() => boolean>(null);
  useLayoutEffect(() => {
    setRoomLeaving(false);
    return () => {
      leavingRoom.current = undefined;
    };
  }, [locationKey]);
  const canLeaveEditor = useCallback(() => {
    if (isCanvasEditPending.current?.() || editorWritePending(sessionStore?.getState().saved)) {
      pushToast('Wait for your changes to finish saving.');
      return false;
    }
    return true;
  }, [sessionStore]);
  const openScenes = (open: boolean) => {
    if (open && !canLeaveEditor()) return;
    map.setChoosing(open);
    if (open) setEditorPanelTool(undefined);
  };
  const onSceneOpened = () => {
    setEditorPanelTool(undefined);
    map.sceneOpened();
  };
  useEffect(() => {
    if (!liveEdit || !frameController?.switchLiveMode || (mode === 'play' && routeMode === 'play' && !liveEditReady)) {
      setLiveFrameMode(undefined);
      return;
    }
    if (mode !== 'edit' || liveEditReady) return;
    let active = true;
    void frameController.switchLiveMode('edit').then(
      () => {
        // Even if history already requested Play, release an acknowledged hold through the save path below.
        if (
          screenMounted.current &&
          frameRef.current === frameController &&
          latestRunScope.current === runScope &&
          liveEditAllowed.current
        )
          setLiveFrameMode({ frame: frameController, scope: runScope, mode: 'edit' });
      },
      () => {
        if (active) setMode('play');
      },
    );
    return () => {
      active = false;
    };
  }, [frameController, liveEdit, liveEditReady, mode, routeMode, runScope, setMode]);
  const requestMode = useCallback(
    async (nextMode: 'play' | 'edit', fromHistory = false) => {
      if (leavingRoom.current || room.snapshot?.role === 'peer') return;
      if (nextMode === 'edit' && !canEdit) return;
      if (mode === nextMode) return;
      if (modeChanging.current) return;
      if (nextMode === 'play' && !liveEdit && !canLeaveEditor()) return;
      if (nextMode === 'play') {
        const currentArena = arenaRef.current;
        if (currentArena.active || currentArena.pending > 0 || currentArena.recoveryRequired) {
          pendingPlayMode.current = {
            frame: frameController,
            scope: runScope,
            location: latestLocation.current,
            fromHistory,
          };
          if (currentArena.active && currentArena.pending === 0 && !currentArena.recoveryRequired) currentArena.close();
          return;
        }
      } else pendingPlayMode.current = undefined;
      if (liveEdit && frameController?.switchLiveMode) {
        const startingLocation = latestLocation.current;
        const change = beginModeChange(frameController);
        let switched = false;
        try {
          if (nextMode === 'play') {
            gizmoRef.current?.cancelUnreleased();
            if (sessionStore) {
              const saved = await sessionStore.getState().flush();
              if (modeChanging.current !== change) return;
              if (!saved) {
                pushToast(sessionStore.getState().error ?? 'Could not save your changes');
                return;
              }
            }
            const saved = await flushLiveScenes(frameController);
            if (modeChanging.current !== change) return;
            if (!saved) {
              pushToast('Could not save your changes');
              return;
            }
          }
          await frameController.switchLiveMode(nextMode);
          if (modeChanging.current !== change) return;
          switched = true;
        } catch {
          return;
        } finally {
          if (
            finishModeChange(change) &&
            !switched &&
            nextMode === 'play' &&
            screenMounted.current &&
            !recoveringPlay.current &&
            liveEditAllowed.current &&
            frameRef.current === frameController &&
            latestRunScope.current === runScope &&
            latestRouteMode.current === 'play'
          )
            setMode('edit', openScene);
        }
        if (!screenMounted.current || frameRef.current !== frameController || latestRunScope.current !== runScope)
          return;
        if (nextMode === 'play') sceneFlush.current = undefined;
        if (fromHistory || latestLocation.current !== startingLocation) {
          // Keep the acknowledgement and let the latest URL decide whether to request a second transition.
          setLiveFrameMode(
            nextMode === 'edit' ? { frame: frameController, scope: runScope, mode: nextMode } : undefined,
          );
          return;
        }
        if (nextMode === 'play') setLiveFrameMode({ frame: frameController, scope: runScope, mode: 'play' });
      }
      if (room.snapshot?.role === 'host') {
        room.session?.send({ t: 'phase', to: nextMode === 'play' ? 'playing' : 'editing' });
      }
      setMode(nextMode);
    },
    [
      beginModeChange,
      canEdit,
      canLeaveEditor,
      finishModeChange,
      flushLiveScenes,
      frameController,
      liveEdit,
      mode,
      openScene,
      room.session,
      room.snapshot?.role,
      runScope,
      sessionStore,
      setMode,
    ],
  );
  useEffect(() => {
    if (!liveEditReady || mode !== 'edit' || routeMode !== 'play' || modePending || modeChanging.current) return;
    if (historyPlay.current === location) return;
    historyPlay.current = location;
    void requestMode('play', true);
  }, [liveEditReady, mode, routeMode, modePending, requestMode, location]);
  const requestRoomMode = useCallback(
    (nextMode: 'play' | 'edit') => {
      if (nextMode === 'edit') {
        pendingRoomPlay.current = false;
        setMode('edit');
        return;
      }
      const currentArena = arenaRef.current;
      if (currentArena.active || currentArena.pending > 0 || currentArena.recoveryRequired) {
        pendingRoomPlay.current = true;
        if (currentArena.active && !currentArena.pending && !currentArena.recoveryRequired) currentArena.close();
        return;
      }
      setMode('play');
    },
    [setMode],
  );
  useEffect(() => {
    if (arena.recoveryRequired && mode === 'play') setMode('edit');
  }, [arena.recoveryRequired, mode, setMode]);
  useEffect(() => {
    const queued = pendingPlayMode.current;
    if (!queued) return;
    if (queued.frame !== frameRef.current || queued.scope !== latestRunScope.current || queued.location !== location) {
      pendingPlayMode.current = undefined;
      return;
    }
    if (arena.pending > 0 || arena.recoveryRequired) return;
    if (arena.active) {
      arenaRef.current.close();
      return;
    }
    pendingPlayMode.current = undefined;
    void requestMode('play', queued.fromHistory);
  }, [arena.active, arena.pending, arena.recoveryRequired, location, requestMode]);
  useEffect(() => {
    if (!pendingRoomPlay.current || arena.pending > 0 || arena.recoveryRequired) return;
    if (arena.active) {
      arenaRef.current.close();
      return;
    }
    pendingRoomPlay.current = false;
    if (room.snapshot?.phase === 'playing') setMode('play');
  }, [arena.active, arena.pending, arena.recoveryRequired, room.snapshot?.phase, setMode]);
  const startArena = useCallback(() => {
    const current = arenaRef.current;
    if (!current.active || current.playing) return false;
    if (leavingRoom.current || modeChanging.current || current.pending > 0 || current.recoveryRequired) return true;
    if (canLeaveEditor()) current.play();
    return true;
  }, [canLeaveEditor]);
  const playFromMenu = useCallback(() => {
    if (!liveEdit && startArena()) return;
    if (editorPlaying || liveEdit) void requestMode('play');
    else if (!leavingRoom.current && canLeaveEditor()) setEditorPlaying(true);
  }, [canLeaveEditor, editorPlaying, liveEdit, requestMode, startArena]);
  const requestEditorMode = useCallback(
    (nextMode: 'play' | 'edit') => {
      if (liveEdit || nextMode !== 'play' || !startArena()) void requestMode(nextMode);
    },
    [liveEdit, requestMode, startArena],
  );
  const leaveRoom = useCallback(
    async (destination = '/all') => {
      if (leavingRoom.current || modeChanging.current || !canLeaveEditor()) return;
      const exit = Symbol();
      leavingRoom.current = exit;
      setRoomLeaving(true);
      try {
        if (
          liveEdit &&
          sessionStore &&
          !(await sessionStore
            .getState()
            .flush()
            .catch(() => false))
        ) {
          if (leavingRoom.current === exit) pushToast(sessionStore.getState().error ?? 'Could not save your changes');
          return;
        }
        if (leavingRoom.current !== exit) return;
        if (liveEdit && !(await flushLiveScenes(frameRef.current))) {
          if (leavingRoom.current === exit) pushToast('Could not save your changes');
          return;
        }
        if (leavingRoom.current !== exit) return;
        try {
          await room.session?.leave();
        } catch {
          if (leavingRoom.current === exit) pushToast('Could not close room cleanly');
        }
        if (leavingRoom.current !== exit) return;
        clearRoomGrant();
        frameRef.current?.dispose();
        void navigate(destination);
      } finally {
        if (leavingRoom.current === exit) {
          leavingRoom.current = undefined;
          setRoomLeaving(false);
        }
      }
    },
    [canLeaveEditor, flushLiveScenes, liveEdit, navigate, room.session, sessionStore],
  );
  const ownsGame = Boolean(canCreate && session && game.data && game.data.ownerId === session.user?.id);
  const signedIn = session?.user?.id !== undefined;
  /** Keeps this moment of play as a named snapshot (#2330) and returns its link; rejects when it cannot. */
  const keepMoment = useCallback(
    async (name: string): Promise<string> => {
      const frame = frameRef.current;
      if (!frame?.captureSave || runningBuildId === undefined || runningBuildId === NO_BUILD_ID)
        throw new Error('snapshot_unavailable');
      return captureSnapshot({ gameId, buildId: runningBuildId, name, capture: () => frame.captureSave!() });
    },
    [gameId, runningBuildId],
  );
  const fileBug = useCallback<FileBug>(
    async (text, log, attempt, captures, replay) => {
      const owner = ownsGame && room.snapshot?.role !== 'peer' && jobBranch === 'main';
      if (!owner) setBugContext({ gameId, buildHash: runningBuildId });
      /* The report and the fix request carry a link that reopens the game at the moment the bug describes. */
      const moment = signedIn ? await keepMoment(`Bug: ${text}`).catch(() => undefined) : undefined;
      const result = await fileBugRequest(
        { admit: admitJob, report: sendReport },
        { gameId, branchId: jobBranch, owner },
        { text, log: moment ? `Snapshot: ${moment}\n${log}` : log, attempt, captures, replay },
      );
      if (result.jobId) {
        void queryClient.invalidateQueries({ queryKey: gameJobsQueryKey(gameId) });
        void queryClient.invalidateQueries({ queryKey: myJobsQueryKey });
      }
      return result;
    },
    [gameId, jobBranch, keepMoment, ownsGame, queryClient, room.snapshot?.role, runningBuildId, signedIn],
  );
  const readBugLog = useCallback(
    () => bugLog({ gameId, buildId: runningBuildId, mode, frame: frameState }),
    [frameState, gameId, mode, runningBuildId],
  );
  const captureBugStills = useCallback(async (): Promise<BugCapture[]> => {
    const frame = frameRef.current;
    if (!frame) return [];
    const requests = [
      [0, 'Now'],
      [5_000, '−5 s'],
      [10_000, '−10 s'],
    ] as const;
    const images = await Promise.all(requests.map(([offsetMs]) => frame.captureStill(offsetMs)));
    return requests.flatMap((request, index) => (images[index] ? [{ label: request[1], ...images[index]! }] : []));
  }, []);
  const captureLook = useCallback(async (fresh?: boolean, signal?: AbortSignal) => {
    const frame = frameRef.current;
    if (!frame) return undefined;
    if (!fresh) return (await frame.captureStill(0))?.image;
    const freshSupported = frame.supportsFreshStill?.() === true;
    const report = frame.state().hd2d;
    const active = () =>
      !signal?.aborted && frameRef.current === frame && (freshSupported || frame.state().hd2d === report);
    return captureSavedLook((now) => frame.captureStill(0, now), active, freshSupported);
  }, []);
  const captureBugReplay = useCallback(
    async (): Promise<BugReplay | undefined> => frameRef.current?.captureReplay?.(),
    [],
  );
  const askForChange = useCallback(() => {
    if (room.snapshot?.role === 'peer' || !canEdit) return;
    requestMode('edit');
    useDock.getState().startEdit({ gameId, branchId: jobBranch, title: game.data?.title ?? '' });
  }, [canEdit, game.data?.title, gameId, jobBranch, requestMode, room.snapshot?.role]);
  const closeMenu = useCallback(() => {
    suppressMenuStart.current = menuOpenRef.current;
    setMenuOpen(false);
  }, [setMenuOpen]);
  const extraProps: GameExtraProps = useMemo(
    () => ({
      gameId,
      branchId: branch,
      buildId: runningBuildId,
      mode,
      canEdit,
      canViewVersions: verified && me.data?.platformRole === 'qa',
      authorityMode: frameState.manifest?.net?.authority,
      onNavigate: closeMenu,
      onRoomCreated: activateRoom,
      onRoomLeave: leaveRoom,
      roomSession: room.session,
      roomSnapshot: room.snapshot,
    }),
    [
      runningBuildId,
      activateRoom,
      branch,
      canEdit,
      verified,
      me.data?.platformRole,
      closeMenu,
      frameState.manifest?.net?.authority,
      gameId,
      leaveRoom,
      mode,
      room.session,
      room.snapshot,
    ],
  );
  const demoPreference = useMutation({
    mutationFn: (demo: boolean) => api(`/games/${encodeURIComponent(gameId)}`, { method: 'PATCH', json: { demo } }),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ['game', gameId] }),
        queryClient.invalidateQueries({ queryKey: ['games'] }),
      ]),
    onError: () => pushToast('Could not update Demo setting'),
  });
  const releasePreference = useMutation({
    mutationFn: (releaseState: 'released' | 'coming_soon') =>
      api(`/games/${encodeURIComponent(gameId)}`, {
        method: 'PATCH',
        json: { releaseState, preserveVisibility: true },
      }),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ['game', gameId] }),
        queryClient.invalidateQueries({ queryKey: ['games'] }),
      ]),
    onError: () => pushToast('Could not update Coming Soon setting'),
  });
  const preferenceAction = useMemo(
    () =>
      mode === 'edit' && canEdit && game.data
        ? [
            {
              id: 'demo',
              label: 'Demo',
              icon: 'settings',
              checked: game.data.demo ?? false,
              disabled: demoPreference.isPending,
              onSelect: () => demoPreference.mutate(!game.data!.demo),
            },
            ...(game.data.canManageRelease
              ? [
                  {
                    id: 'coming-soon',
                    label: 'Coming Soon',
                    icon: 'settings',
                    checked: game.data.releaseState === 'coming_soon',
                    disabled: releasePreference.isPending,
                    onSelect: () =>
                      releasePreference.mutate(game.data!.releaseState === 'coming_soon' ? 'released' : 'coming_soon'),
                  },
                ]
              : []),
          ]
        : [],
    [
      mode,
      canEdit,
      game.data,
      demoPreference.isPending,
      demoPreference.mutate,
      releasePreference.isPending,
      releasePreference.mutate,
    ],
  );
  /* Keep this moment: a link that reopens the game here, on this build, without touching anyone's save (#2330). */
  const snapshotAction = useMemo(
    () =>
      signedIn && roomId === undefined
        ? [
            {
              id: 'snapshot',
              label: 'Share this moment',
              icon: 'link',
              disabled: frameState.bridgeState !== 'ready',
              onSelect: (): void => {
                void keepMoment(snapshotName(game.data?.title)).then(deliverSnapshotLink, () =>
                  pushToast('Could not keep this moment'),
                );
              },
            },
          ]
        : [],
    [frameState.bridgeState, game.data?.title, keepMoment, roomId, signedIn],
  );
  const savingEditorChanges = editorWritePending(sessionView?.saved);
  const playMenuDisabled =
    room.snapshot?.role === 'peer' ||
    (savingEditorChanges && !liveEdit) ||
    modePending ||
    arena.pending > 0 ||
    arena.recoveryRequired;
  // Wait for the rail's defaults so the fallback cannot start a second draft just before the rail mounts.
  const lightingDefaultsPending = !activePreview && hasDeclaredEditorPanels && shippedDesign.isLoading;
  const { actions: lightingMenuActions, details: lightingDetails } = useLightingMenu(
    isGameRoute &&
      !lightingDefaultsPending &&
      mode === 'edit' &&
      canEdit &&
      !!frameState.hd2d?.doc &&
      !!frameController?.applyHd2d,
  );
  const playMenuControls = useMemo(
    () =>
      mode === 'play' || frameState.manifest?.capabilities.includes('scenery')
        ? {
            actions: [
              ...(mode === 'edit'
                ? [
                    {
                      id: 'play',
                      label: 'Play',
                      icon: 'play',
                      disabled: playMenuDisabled,
                      onSelect: playFromMenu,
                    },
                  ]
                : []),
              {
                id: 'games',
                label: mode === 'play' ? 'Leave game' : 'Games',
                icon: mode === 'play' ? 'signOut' : 'games',
                onPausePanel: true,
                onSelect: (): void => void leaveRoom(),
              },
              ...preferenceAction,
              ...snapshotAction,
              ...lightingMenuActions,
              ...(mode === 'play' && canEdit
                ? [
                    {
                      id: 'edit',
                      label: 'Edit',
                      icon: 'edit',
                      onPausePanel: true,
                      disabled: room.snapshot?.role === 'peer' || !canEdit,
                      onSelect: (): void => {
                        void requestMode('edit');
                      },
                    },
                  ]
                : []),
              ...(canCreate
                ? [
                    {
                      id: 'ask-change',
                      label: 'Ask for a change',
                      icon: 'speak',
                      disabled: room.snapshot?.role === 'peer' || !canEdit,
                      onSelect: askForChange,
                    },
                  ]
                : []),
            ],
            extras: gameExtraElements('topbar', extraProps),
            editorGameId: canEdit ? gameId : undefined,
            bug: {
              file: fileBug,
              readLog: readBugLog,
              captureStills: captureBugStills,
              captureReplay: captureBugReplay,
            },
            hideButton: hidesHostPause(mode, frameState),
          }
        : {
            actions: [
              {
                id: 'play',
                label: 'Play',
                icon: 'play',
                disabled: playMenuDisabled,
                onSelect: playFromMenu,
              },
              { id: 'games', label: 'Games', icon: 'games', onSelect: (): void => void leaveRoom() },
              ...preferenceAction,
              ...snapshotAction,
              ...lightingMenuActions,
              ...(canCreate
                ? [
                    {
                      id: 'ask-change',
                      label: 'Ask for a change',
                      icon: 'speak',
                      disabled: room.snapshot?.role === 'peer' || !canEdit,
                      onSelect: askForChange,
                    },
                  ]
                : []),
            ],
            extras: gameExtraElements('topbar', extraProps),
            editorGameId: canEdit ? gameId : undefined,
            bug: {
              file: fileBug,
              readLog: readBugLog,
              captureStills: captureBugStills,
              captureReplay: captureBugReplay,
            },
          },
    [
      askForChange,
      arena.pending,
      arena.recoveryRequired,
      canCreate,
      canEdit,
      captureBugStills,
      captureBugReplay,
      extraProps,
      liveEdit,
      modePending,
      gameId,
      frameState.bridgeState,
      frameState.hostPauseVisible,
      frameState.back?.enabled,
      fileBug,
      leaveRoom,
      lightingMenuActions,
      mode,
      playFromMenu,
      playMenuDisabled,
      requestMode,
      readBugLog,
      room.snapshot?.role,
      savingEditorChanges,
      preferenceAction,
      snapshotAction,
    ],
  );
  const menuControls = useMemo(
    () => ({
      ...playMenuControls,
      editor:
        isGameRoute && (mode === 'edit' || liveEdit)
          ? {
              mode,
              modeDisabled: playMenuDisabled || roomLeaving,
              title: game.data?.title,
              onModeChange: requestEditorMode,
              onBack: () => void leaveRoom(),
              onNavigate: (path: string) => void leaveRoom(path),
            }
          : undefined,
    }),
    [
      game.data?.title,
      isGameRoute,
      leaveRoom,
      liveEdit,
      mode,
      modePending,
      playMenuControls,
      playMenuDisabled,
      requestEditorMode,
      room.snapshot?.role,
      roomLeaving,
      savingEditorChanges,
    ],
  );
  useGameMenuControls(holdingList ? undefined : menuControls);

  // Keep the player save queue alive while the same frame is held for editing.
  const hudAvailable =
    (mode === 'play' || liveEdit) &&
    frameRef.current !== undefined &&
    frameState.manifest !== undefined &&
    activeSnapshot !== undefined;
  /* The game confirmed the snapshot's payload: the review Play gate reads this from the app window. */
  const snapshotRestored =
    snapshotId !== undefined &&
    snapshotLoaded === snapshotId &&
    mode === 'play' &&
    frameState.bridgeState === 'ready' &&
    !frameState.startupSaveError;
  useEffect(() => {
    if (snapshotRestored) markSnapshotOpen(snapshotId, 'restored');
  }, [snapshotId, snapshotRestored]);
  const { onSavePersisted: onAwaySavePersisted, resetAway } = useAwayPause({
    /* A slice and a snapshot run keep no away save: reopening either starts from its link again. */
    frame: mode === 'play' && !isSlice && !snapshotId ? frameController : undefined,
    gameId: isSlice || snapshotId ? '' : gameId,
    buildId: isSlice || snapshotId ? undefined : runningBuildId,
    solo: roomId === undefined,
    captureSaves: mode === 'play' && hudAvailable && !isSlice && !snapshotId,
    menuOpen,
    requestRoomPause: () => requestRoomPause(true),
    openMenu: () => {
      awayHold.current = true;
      setMenuOpen(true);
      if (roomId !== undefined) setCloseLocked(true);
    },
    releaseHold: () => {
      awayHold.current = false;
      setCloseLocked(false);
    },
  });

  const applyLiveScene = useCallback((doc: SceneDoc) => frameRef.current?.applyScene?.(doc), []);
  const playFailed =
    (accessFailed ||
      (frameState.bridgeState === 'error' && !autoRetrying) ||
      designLoadFailed ||
      (otherBuild && linkedDesign.isError)) &&
    !(mode === 'edit' && map.open);
  useEffect(() => {
    if (!holdingList) return;
    const noFrame =
      noBuild &&
      !waitingForPreview &&
      !waitingForStage &&
      !waitingForScenery &&
      !activePreview &&
      !activeStage &&
      !scenerySource.isPending &&
      frameState.bridgeState === 'ready';
    if (accessFailed) onEntryReady?.('ready');
    else if (!accessPending && !canEdit && !roomPeer) onEntryReady?.('denied');
    else if ((mode === 'edit' && (gameShown || noFrame)) || playFailed) onEntryReady?.('ready');
  }, [
    holdingList,
    mode,
    gameShown,
    noBuild,
    waitingForPreview,
    waitingForStage,
    waitingForScenery,
    activePreview,
    activeStage,
    scenerySource.isPending,
    frameState.bridgeState,
    playFailed,
    accessPending,
    accessFailed,
    canEdit,
    roomPeer,
    onEntryReady,
  ]);
  const { reportFault, reportRestoreError } = usePlayTelemetry({
    gameId,
    buildId: runningBuildId,
    frameState,
    failed: playFailed,
    designLoadFailed,
  });
  /* A disconnected room cannot resume a held match; a menu opened over a running one still closes. */
  const roomHeld =
    roomId !== undefined &&
    room.snapshot?.status !== 'connected' &&
    (room.snapshot?.matchPause !== undefined || awayHold.current);
  const scenesVisible = frameState.editorPanels?.map?.visible !== false;
  const mapPanelAvailable =
    !!frameState.manifest?.editorPanels?.some((panel) => panel.id === 'map') &&
    !!(activePreview ? previewDesign.data?.doc : shippedDesign.data?.doc);
  const replayFrame = mode === 'edit' && !liveEdit && frameController?.seekReplay ? frameController : undefined;
  // Runtime lighting carries its own saved look. Only manifest-declared controls need the build defaults.
  const editorDefaults = activePreview
    ? previewDesign.data?.doc
    : hasDeclaredEditorPanels
      ? shippedDesign.data?.doc
      : (linkedSnapshot ?? activeSnapshot)?.doc;
  const lighting =
    frameState.hd2d?.doc && frameController?.applyHd2d
      ? {
          report: frameState.hd2d,
          apply: frameController.applyHd2d,
          onSave: (doc: Hd2dDoc) => saveLighting(doc),
          details: lightingDetails,
        }
      : undefined;
  const lightingInRail = !!(lighting && editorDefaults && editorManifest && sessionStore && sessionView);
  const gameStage = (
    <div className="game-stage-area" data-edit-frame={mode === 'edit' ? '' : undefined}>
      {mode === 'edit' && (!liveEdit || liveEditReady) && scenesVisible && (
        <SceneStrip
          key={gameId}
          gameId={gameId}
          preserveRun={liveEdit}
          beforeOpen={async () => canLeaveEditor() && (!liveEdit || (await flushBeforeSceneChange()))}
          build={runningBuildId}
          scenarios={frameState.manifest?.scenarios}
          revision={map.revision}
          onSceneOpen={onSceneOpened}
          panelOpen={map.choosing}
          onOpenChange={openScenes}
          onAvailabilityChange={reportSceneAvailability}
          hideToggle={map.open || mapPanelAvailable}
          compactToggle
        />
      )}
      {mode === 'edit' && lighting && !lightingInRail && !lightingDefaultsPending && (
        <Hd2dPanel {...lighting} hideLauncher={map.open} />
      )}
      <div className="game-stage" ref={setStageElement}>
        {replayFrame ? (
          <GlassButton
            className="replay-viewer-toggle"
            onClick={() => setReplayViewerOpen((open) => !open)}
            aria-expanded={replayViewerOpen}
          >
            Replay
          </GlassButton>
        ) : null}
        {replayFrame && replayViewerOpen ? (
          <ReplayViewer frame={replayFrame} onClose={() => setReplayViewerOpen(false)} />
        ) : null}
        {frameState.bridgeState === 'ready' &&
        frameState.firstFrame &&
        frameState.back?.enabled &&
        !menuOpen &&
        room.snapshot?.matchPause === undefined ? (
          <GlassOrb
            className={`studio-back-button studio-menu-button${mode === 'edit' || liveEdit ? ' edit-game-back' : ''}`}
            data-game-play="true"
            aria-label={frameState.back.label ?? 'Back'}
            onClick={() => frameRef.current?.back?.()}
          >
            <Icon name="arrowLeft" />
          </GlassOrb>
        ) : null}
        <div className="game-frame" ref={containerRef} />
        {mode === 'edit' && editReady && (
          <div inert={!!lightingDetails} style={lightingDetails ? { visibility: 'hidden' } : undefined}>
            <MapWorkspace
              gameId={gameId}
              scene={routeMode === 'play' && liveEditReady ? openScene : map.scene}
              suspendDialogs={!isGameRoute || !!lightingDetails || roomLeaving || modePending}
              browse={map.choosing && !map.open && frameState.editorPanels?.map?.visible !== false}
              onOpen={map.setOpen}
              onScenes={() => openScenes(!map.choosing)}
              onLiveScene={liveEdit ? applyLiveScene : undefined}
              sessionKey={sceneSession}
              canWrite={canWriteScene}
              registerFlush={registerSceneFlush}
              onSaved={map.saved}
            />
          </div>
        )}
        {mode === 'play' && frameController !== undefined ? (
          <DiagnosticsOverlay
            enabled={searchParams.get('net') === '1'}
            build={build}
            read={() => frameController.netInfo()}
            room={() => roomFacts(room.snapshot)}
            transport={() => ({ rttMs: room.snapshot?.rttMs })}
          />
        ) : null}
        {!designLoadFailed &&
        !(otherBuild && linkedDesign.isError) &&
        (!noBuild || activePreview !== undefined || linkedSnapshot !== undefined) &&
        frameState.bridgeState !== 'error' ? (
          <LoadingLayer
            key={`${linkedSnapshot?.buildId ?? activePreview?.accessId ?? activeSnapshot?.buildId ?? 'pending'}-${frameAttempt}`}
            game={game.data ?? listedGame ?? { title: '' }}
            gameId={gameId}
            buildId={linkedSnapshot?.buildId ?? activePreview?.buildId ?? activeSnapshot?.buildId}
            metadataReady={!!(game.data ?? listedGame) || game.isError}
            load={frameState.load}
            firstFrame={frameState.firstFrame}
          />
        ) : null}
        {mode === 'edit' && !editorPlaying && !sessionView?.readOnly && arena.selected && !arena.playing ? (
          <ArenaSurface arena={arena} />
        ) : null}
        {mode === 'edit' &&
        (!editorPlaying || liveEdit) &&
        !arena.selected &&
        frameRef.current !== undefined &&
        editorManifest !== undefined &&
        sessionStore !== undefined &&
        canvasOptions !== undefined ? (
          <GizmoOverlay
            ref={gizmoRef}
            activePrefab={canvasOptions.prefab}
            frame={frameRef.current}
            manifest={editorManifest}
            session={sessionStore}
            snap={canvasOptions.snap}
            pendingEditRef={isCanvasEditPending}
            onRequestPlacement={
              requestOnly && (noBuild || canvasOptions.prefab !== undefined) ? requestFallbackPlacement : undefined
            }
            onRequestDelete={
              noBuild && !sidePreview
                ? (entity) =>
                    submitEditRequest(
                      editJobRequest(
                        { gameId, branchId: jobBranch },
                        `Remove ${describeRequestedEntity(entity)}.`,
                        'now',
                        `edit:${crypto.randomUUID()}`,
                      ),
                    )
                : undefined
            }
            onRequestTransform={
              noBuild && !sidePreview
                ? (entity, gizmo, target) =>
                    submitEditRequest(
                      editJobRequest(
                        { gameId, branchId: jobBranch },
                        `Change ${describeRequestedEntity(entity)} using ${gizmo}: ${JSON.stringify(target)}.`,
                        'now',
                        `edit:${crypto.randomUUID()}`,
                      ),
                    )
                : undefined
            }
            allowReadOnlyRequests={noBuild}
          />
        ) : null}
        {hudAvailable &&
        frameRef.current !== undefined &&
        frameState.manifest !== undefined &&
        activeSnapshot !== undefined ? (
          <PlatformHud
            key={`platform-hud-${gameId}`}
            playActive={mode === 'play'}
            build={build}
            frame={frameRef.current}
            gameId={gameId}
            gameTitle={game.data?.title}
            actions={frameState.manifest.inputs.actions}
            controlBindings={frameState.manifest.controlBindings}
            controlReservedKeys={frameState.manifest.controlReservedKeys}
            gameOptions={frameState.manifest.gameOptions}
            runOptions={frameState.runOptions}
            onRunOptionsClose={(play) => frameRef.current?.closeRunOptions?.(play)}
            open={menuOpen || room.snapshot?.matchPause !== undefined}
            paused={
              roomId === undefined
                ? menuOpen
                : room.snapshot?.matchPause !== undefined || (menuOpen && awayHold.current)
            }
            resumeDisabled={roomHeld}
            pauseName={room.snapshot?.matchPause?.name}
            resumeAt={room.snapshot?.matchPause?.resumeAt}
            serverOffsetMs={room.snapshot?.serverOffsetMs}
            saveContext={{ branch, buildId: runningBuildId ?? activeSnapshot.buildId }}
            saves={!isSlice && !snapshotId && frameState.manifest.saves}
            saveWritesDisabled={frameState.startupSaveError}
            manualLoadDisabled={frameState.startupRecoveryUnavailable}
            setCloseLocked={setCloseLocked}
            onSavePersisted={onAwaySavePersisted}
            manualSaveSlots={frameState.manifest.manualSaveSlots}
            saveSchema={frameState.manifest.saveSchema}
            migratesFrom={frameState.manifest.migratesFrom}
            onLeave={() => void leaveRoom()}
            onRestart={
              roomId === undefined
                ? () => {
                    suppressMenuStart.current = true;
                    setMenuOpen(false);
                    resetAway();
                    skipRestore.current = true;
                    setFrameAttempt((attempt) => attempt + 1);
                  }
                : undefined
            }
            onEdit={
              canEdit
                ? () => {
                    suppressMenuStart.current = true;
                    if (roomId !== undefined && awayHold.current) room.session?.send({ t: 'match.resume.request' });
                    setCloseLocked(false);
                    setMenuOpen(false);
                    void requestMode('edit');
                  }
                : undefined
            }
            editDisabled={
              room.snapshot?.role === 'peer' ||
              !canEdit ||
              (roomId !== undefined && room.snapshot?.status !== 'connected')
            }
            playerOnly={
              !verified ||
              !(
                me.data?.capability === 'creator' ||
                me.data?.platformRole === 'admin' ||
                me.data?.platformRole === 'maintainer'
              )
            }
            onMoreHost={setMoreHost}
            onFileBug={fileBug}
            captureBugStills={captureBugStills}
            captureBugReplay={captureBugReplay}
            bugLog={readBugLog}
            onResume={() => {
              if (roomHeld) return;
              setCloseLocked(false);
              if (roomId !== undefined && (room.snapshot?.matchPause || awayHold.current))
                room.session?.send({ t: 'match.resume.request' });
              setMenuOpen(false);
            }}
          />
        ) : null}
        <GameExtras placement="hud" {...extraProps} />
        {activeSnapshot && updateGate.current.opened ? (
          <UpdateIndicator
            key={launchScope}
            initialResult={design.data?.release}
            currentBuildId={activeSnapshot.buildId}
            gameId={gameId}
            onPublishedBuild={setPublishedBuildId}
            onError={reportUpdateFailure}
            onUpdate={() => window.location.reload()}
          />
        ) : null}
        <GameExtras placement="overlay" {...extraProps} />
        <RoomLayer
          gameTitle={game.data?.title ?? ''}
          lastSaveAt={lastSaveAt}
          camera={watcherCamera}
          onCamera={(cameraMode) => {
            setWatcherCamera(cameraMode);
          }}
          onLeave={() => void leaveRoom()}
          onMode={requestRoomMode}
          onSelection={(ids) => frameRef.current?.select(ids)}
          snapshot={room.snapshot}
        />
      </div>
    </div>
  );
  const selectTool = (tool: string) => {
    arena.close();
    setEditorPlaying(false);
    sessionStore?.getState().setTool(tool);
  };
  const editorChrome =
    mode === 'edit' && editorManifest !== undefined && sessionView !== undefined && sessionStore !== undefined ? (
      <EditorChrome
        gameId={gameId}
        gameName={game.data?.title}
        gameImage={game.data?.coverUrl}
        onAttachAssets={(items) => stageChatAssets(editorAssetDraftKey(gameId, jobBranch), items)}
        manifest={editorManifest}
        editorSearch={searchParams.toString()}
        onCatalogueNavigate={(path) => navigate(path)}
        suspendEditorPortals={!isGameRoute || roomLeaving || modePending}
        requestedAssetSlot={
          searchParams.has('assetPicker')
            ? {
                controlId: searchParams.get('assetPicker') ?? '',
                entityId: searchParams.get('assetPickerTarget') ?? undefined,
              }
            : undefined
        }
        onAssetSlotRestored={() =>
          setSearchParams(
            (current) => {
              const next = new URLSearchParams(current);
              next.delete('assetPicker');
              next.delete('assetPickerTarget');
              return next;
            },
            { replace: true },
          )
        }
        sceneryAssets={scenerySource.data?.assets}
        buildPinnedAssets={!!paletteBuildId && !activePreview && !!scenerySource.data}
        session={sessionView}
        defaults={editorDefaults}
        lighting={
          lightingInRail && lighting
            ? {
                ...lighting,
                onSave: (doc, changes) =>
                  saveLighting(
                    doc,
                    changes?.length ? defaultSaveInstruction(changes, sessionStore.getState().headRev) : undefined,
                  ),
              }
            : undefined
        }
        propertyDefaults={sessionView.ephemeral ? sessionView.previewBaseline : propertyBaseline.data?.doc}
        overrideKeys={applicableOverrideKeys(sessionView.ephemeral, baselineReady, propertyBaseline.data?.overrides)}
        baselineReady={baselineReady}
        baselineError={
          !sessionView.ephemeral && !sessionView.readOnly && propertyBaseline.isError
            ? 'Could not load editor defaults. Try reopening the editor.'
            : undefined
        }
        arena={arena}
        onPanelAction={(id) => {
          frameRef.current?.setMode('edit');
          frameRef.current?.editorAction?.(id);
          if (editorPlaying && !liveEdit) frameRef.current?.setMode('play');
        }}
        panelState={frameState.editorPanels}
        captureLook={captureLook}
        compareRoot={stageElement}
        onPanelRevert={(changes) => {
          const state = sessionStore.getState();
          const commands = changes.flatMap(({ resets }) => resets);
          const structural = changes.flatMap(({ structural }) => (structural ? [structural] : []));
          const uniqueGroups = structural.filter(
            (group, index) => structural.findIndex((other) => other.prefab === group.prefab) === index,
          );
          if (uniqueGroups.length > 0) {
            const resets = commands.filter(
              (command): command is Extract<EditorCommand, { op: 'reset' }> => command.op === 'reset',
            );
            void state.resetInstances({ groups: uniqueGroups, resets });
            return;
          }
          if (commands.length)
            void state.submit(
              createIntent(state.doc, commands, 'Reverted tuning', {
                baseValues: Object.assign({}, ...changes.map(({ baseValues }) => baseValues)),
              }),
            );
        }}
        onPanelSave={(changes) => {
          try {
            const instruction = defaultSaveInstruction(changes, sessionStore.getState().headRev);
            submitEditRequest(
              editJobRequest({ gameId, branchId: jobBranch }, instruction, 'now', `edit:${crypto.randomUUID()}`),
            );
          } catch (error) {
            pushToast(error instanceof Error ? error.message : 'Could not save these changes.');
          }
        }}
        onSelection={(ids) => frameRef.current?.select(ids)}
        onRequestLight={noBuild && !sidePreview ? requestLight : undefined}
        onCommand={(command) => {
          if (noBuild && !sidePreview) {
            submitEditRequest(
              editJobRequest(
                { gameId, branchId: jobBranch },
                `Apply this editor change: ${JSON.stringify(command)}.`,
                'now',
                `edit:${crypto.randomUUID()}`,
              ),
            );
            return;
          }
          const state = sessionStore.getState();
          void state.submit(
            createIntent(state.doc, [command], command.op === 'invoke' ? command.command : command.control),
          );
        }}
        onTool={selectTool}
        canChangeTool={canLeaveEditor}
        onUndo={() => void sessionStore.getState().undo()}
        onRedo={() => void sessionStore.getState().redo()}
        onDelete={(entityId) => {
          const state = sessionStore.getState();
          if (noBuild && !sidePreview) {
            submitEditRequest(
              editJobRequest(
                { gameId, branchId: jobBranch },
                `Remove ${describeRequestedEntity(state.doc.entities[entityId], entityId)}.`,
                'now',
                `edit:${crypto.randomUUID()}`,
              ),
            );
            return;
          }
          void state.submit(deleteEntityIntent(state.doc, entityId, `Removed ${state.doc.entities[entityId]?.prefab}`));
        }}
        onDuplicate={(entityId) => {
          const state = sessionStore.getState();
          const source = state.doc.entities[entityId];
          if (source === undefined) return;
          if (noBuild && !sidePreview) {
            submitEditRequest(
              editJobRequest(
                { gameId, branchId: jobBranch },
                `Copy ${describeRequestedEntity(source)}.`,
                'now',
                `edit:${crypto.randomUUID()}`,
              ),
            );
            return;
          }
          const entity = copyEntity(source, createStableId('e_'));
          void state.submit(createEntityIntent(state.doc, entity, `Copied ${source.prefab}`));
        }}
        onInstanceCount={(change) => {
          if (noBuild && !sidePreview) {
            submitEditRequest(
              editJobRequest(
                { gameId, branchId: jobBranch },
                `${change.direction > 0 ? 'Add' : 'Remove'} one ${JSON.stringify(change.prefab)} instance.`,
                'now',
                `edit:${crypto.randomUUID()}`,
              ),
            );
            return Promise.resolve({ ok: true });
          }
          const work = changeInstanceCount(change, frameState.manifest!, frameRef.current!, sessionStore);
          sessionStore.getState().trackGesture?.(work);
          return work;
        }}
        assetSelection={{ prefab: pickedPrefab, onChange: setPickedPrefab }}
        onCanvasChange={setCanvasOptions}
      />
    ) : null;

  if (searchParams.get('mode') === 'edit' && accessPending) {
    return <section className="game-screen" aria-label="Play and edit" />;
  }

  // Direct canvas actions are limited to selection and placement. Terrain is painted through a palette prefab.
  const availableTools = new Set(editorManifest?.tools.filter((tool) => tool === 'select' || tool === 'place'));
  if (editorChrome) {
    const declaredControls = (editorManifest as typeof editorManifest & { controls?: unknown[] })?.controls;
    // Select also opens the tray for editor controls, even without a canvas tool declaration.
    if (editorManifest?.palette?.items.length) availableTools.add('place');
    if (
      declaredControls?.length ||
      editorManifest?.palette?.categories.length ||
      editorManifest?.editorPanels?.length ||
      editorManifest?.tools.some((tool) => tool === 'sculpt' || tool === 'path')
    )
      availableTools.add('select');
  }

  return (
    <section
      className={`game-screen is-${mode === 'edit' ? 'editing' : 'playing'}${frameState.manifest?.capabilities.includes('scenery') ? ' is-scenery' : ''}${['not-saved', 'read-only', 'retrying'].includes(editStartup ?? sessionView?.saved ?? '') ? ' is-unsaved' : ''}`}
      aria-label="Play and edit"
      aria-busy={modePending || undefined}
      inert={modePending || undefined}
    >
      <div
        data-game-underlay
        style={{ display: 'contents', visibility: isGameRoute ? 'visible' : 'hidden' }}
        inert={!isGameRoute || roomLeaving}
      >
        {mode === 'edit' && (
          <EditorSaveStatus
            saved={savedLabel(editStartup ?? sessionView?.saved)}
            arenaRetry={
              arena.recoveryRequired ? { disabled: arena.pending > 0, retry: () => arena.close(true) } : undefined
            }
          />
        )}
        <GameEditWorkspace
          editing={mode === 'edit' && (!liveEdit || liveEditReady)}
          panelMapOpen={map.choosing || map.open}
          onPanelMap={() => {
            if (!canLeaveEditor()) return;
            if (map.open) map.close();
            else openScenes(!map.choosing);
          }}
          onPanelMapClose={() => {
            map.close();
            setPicksQuery(null);
          }}
          strip={(visible) => (
            <EditorAssetStrip
              gameId={gameId}
              visible={visible}
              build={runningBuildId}
              scenarios={frameState.manifest?.scenarios}
              scenesVisible={scenesVisible && !map.choosing}
              sceneRevision={map.revision}
              preserveRun={liveEdit}
              beforeOpenScene={async () => canLeaveEditor() && (!liveEdit || (await flushBeforeSceneChange()))}
              onOpenScene={onSceneOpened}
              assetsReady={frameState.bridgeState !== 'connecting'}
              palette={editorManifest?.palette}
              selectedPrefab={pickedPrefab}
              onPickPrefab={
                !map.open &&
                !map.choosing &&
                editorChrome &&
                sessionStore &&
                (!sessionView?.readOnly || (requestOnly && noBuild && !otherBuild))
                  ? (prefab) => {
                      if (!canLeaveEditor()) return false;
                      setPickedPrefab(prefab);
                      setEditorPlaying(false);
                      sessionStore.getState().setTool('place');
                    }
                  : undefined
              }
              picksQuery={isGameRoute ? picksQuery : null}
              onOpenPicks={setPicksQuery}
              onClosePicks={() => setPicksQuery(null)}
            />
          )}
          game={gameStage}
          toolRail={
            <FocusZone id={EDITOR_FOCUS_ZONES.tools} className="edit-workspace-rail" domNavigation="vertical">
              <EditorToolRail
                tools={[...availableTools]}
                active={editorPlaying ? undefined : sessionView?.tool}
                readOnly={sessionView?.readOnly || room.snapshot?.role === 'peer'}
                allowReadOnlyPlacement={noBuild && requestOnly && room.snapshot?.role !== 'peer'}
                canUndo={!map.open && sessionView?.canUndo}
                sceneOpen={map.choosing}
                onTool={
                  sessionStore && !map.open
                    ? (tool) => {
                        if (!canLeaveEditor()) return;
                        selectTool(tool);
                        openScenes(false);
                        setEditorPanelTool((current) => (current === tool ? undefined : tool));
                      }
                    : undefined
                }
                onScenes={scenesVisible && scenesForGame === gameId ? () => openScenes(!map.choosing) : undefined}
                onUndo={sessionStore ? () => void sessionStore.getState().undo() : undefined}
              />
            </FocusZone>
          }
          conversation={{
            gameId,
            branchId: jobBranch,
            title: game.data?.title ?? '',
            ...conversation,
            reading: searchParams.get('composer') === 'stacked' ? 'stacked' : 'inline',
          }}
          editor={editorChrome}
          editorOpen={editorPanelTool !== undefined}
        />
      </div>
      {/* The map maker edits the scene document, not the running build: a game that failed to load waits behind it. */}
      {playFailed &&
      (isGameRoute || isScopeRoute || accessFailed) &&
      !(isScopeRoute && verified && !me.isError && !account.isError) ? (
        <div className="screen-error" role="alert">
          {frameState.errorCode === 'runtime-unsupported' ? (
            <p>This game isn’t available to play here yet.</p>
          ) : (
            <GlassButton
              tone="go"
              onClick={() => {
                if (game.isError) void game.refetch();
                if (me.isError) void me.refetch();
                if (account.isError) void account.refetch();
                if (designLoadFailed) void design.refetch();
                if (activeSnapshot?.buildId === NO_BUILD_ID) void scenerySource.refetch();
                if (linkedDesign.isError) void linkedDesign.refetch();
                if (draftGrant.isError) void draftGrant.refetch();
                setFrameAttempt((attempt) => attempt + 1);
              }}
            >
              Try again
            </GlassButton>
          )}
        </div>
      ) : null}
      {canEdit && pendingBuild ? (
        <div style={{ display: 'contents', visibility: isGameRoute ? 'visible' : 'hidden' }} inert={!isGameRoute}>
          <ReapplyCard
            report={pendingBuild.report}
            onConfirm={(choices) => {
              void submitReapply(gameId, branch, choices)
                .then(() => {
                  setAdopted({ gameId, branch, snapshot: pendingBuild.snapshot });
                  setPendingBuild(undefined);
                })
                .catch(() => pushToast('Update failed'));
            }}
          />
        </div>
      ) : null}
      {(!isScopeRoute || (!me.isError && !account.isError)) &&
      (canEdit || (verified && (me.data?.platformRole === 'qa' || (isScopeRoute && !accessPending)))) ? (
        <Outlet
          context={{
            readOnly: !canEdit,
            accessUnavailable: game.isError,
            retryAccess: () => game.refetch(),
            jobBranch,
          }}
        />
      ) : null}
    </section>
  );
}

function describeRequestedEntity(entity: Entity | undefined, fallbackId?: string): string {
  return JSON.stringify({
    id: entity?.id ?? fallbackId,
    prefab: entity?.prefab,
    sceneryItemId: entity?.props.sceneryItemId,
  });
}

function editorWritePending(saved: EditorSessionState['saved'] | undefined): boolean {
  return saved === 'saving' || saved === 'retrying';
}

function savedLabel(saved: EditorSessionState['saved'] | undefined): string {
  switch (saved) {
    case 'saving':
      return 'Saving…';
    case 'retrying':
      return 'Not saved, retrying…';
    case 'not-saved':
      return 'Not saved';
    case 'read-only':
      return 'Read only';
    default:
      return 'Saved';
  }
}

function reportUpdateFailure(): void {
  pushToast('Update check failed');
}

function GameExtras({ placement, ...props }: GameExtraProps & { placement: 'topbar' | 'hud' | 'overlay' }) {
  return gameExtraElements(placement, props);
}

function gameExtraElements(placement: 'topbar' | 'hud' | 'overlay', props: GameExtraProps) {
  return gameExtras
    .filter((extra) => extra.placement === placement)
    .map(({ id, Component }) => <Component key={id} {...props} />);
}
