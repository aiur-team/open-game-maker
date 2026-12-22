import { Icon } from '../../components/Icon';
import { GlassButton, GlassOrb, GlassPinnedNav } from '../../components/glass';
import { applicableOverrideKeys, useEditorBaseline } from '../../features/editor/useEditorBaseline';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Outlet, useLocation, useMatch, useNavigate, useParams, useSearchParams } from 'react-router';

import {
  missingWasmRequirement,
  requestsIsolatedGameShell,
  WASM_THREADS_PARAM,
  type CreateJobRequest,
  type EditorCommand,
  type Entity,
  type ReapplyReport,
  type SceneHead,
} from '@ogm/contracts/browser';
import type { ReplayRecord } from '@gm/host';

import type { OgmHost } from '../../app/testHook';
import { useGameMenu, useGameMenuControls } from '../../app/GameMenu';
import { useAskForChange } from './ask-for-change';
import { editorAssetDraftKey, stageChatAssets } from '../../features/build-chat/asset-draft';
import { AGENT_EDITS_REQUIRE_MAIN, editJobRequest } from '../../features/build-chat/edit';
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
  requestArtifactAccess,
  requestSceneGrant,
  NO_BUILD_ID,
  submitReapply,
  type DesignSnapshot,
  type PublishedRelease,
} from '../../features/editor/api';
import { GameEditor, usesEditorShell, type EditorBar } from '../../features/editor/GameEditor';
import { HintStrip } from '../../features/editor/HintStrip';
import { ArenaSurface, useArena } from '../../features/editor/arena';
import { ReplayControls } from '../../features/editor/ReplayViewer';
import { defaultSaveInstruction } from '../../features/editor/default-save';
import { parseAchievementUpdate, type GameEventKind } from '../../features/editor/hud/achievements';
import { persistAchievement } from '../../features/editor/hud/achievements-api';
import { loadGameSettings } from '../../features/settings/useGameSettings';
import { openInGame } from '../../features/editor/scenes/open-in-game';
import { SceneStrip } from '../../features/editor/scenes/SceneStrip';
import { Hd2dPanel } from '../../features/editor/hd2d/Hd2dPanel';
import type { Hd2dDoc } from '../../features/editor/hd2d/controls';
import { hd2dSaveRequest } from '../../features/editor/hd2d/save';
import { AssetLibrary } from '../../features/editor/library/AssetLibrary';
import { fallbackEditRequest, previewEditRequest } from '../../features/editor/fallback-request';
import { GizmoOverlay } from '../../features/editor/GizmoOverlay';
import { changeInstanceCount } from '../../features/editor/instanceCount';
import {
  hidesHostPause,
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
import {
  bugContext,
  lastReportError,
  registerReportCapture,
  sendReport,
  setBugContext,
} from '../../features/bug-report';
import type { BugCapture, BugReplay, FileBug } from '../../features/game-menu/bug-capture';
import { useBugControls } from './use-bug-controls';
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
import { ApiError } from '../../lib/api/client';
import { pushToast } from '../../lib/notify/slice';
import { MapEditor } from '../../features/editor/map/MapEditor';
import { DiagnosticsOverlay } from '../../net/diagnostics/DiagnosticsOverlay';
import { isDirectRoomEntry, RoomLayer } from '../../features/room/RoomLayer';
import { useRoomRuntime } from '../../features/room/useRoomRuntime';
import { useMenuRoomPause } from '../../features/room/useMenuRoomPause';
import { jobBranchName, useBranches } from '../games/useBranches';
import type { GameSummary } from '../games/types';
import { clearRoomGrant, storeRoomGrant, useJoinGrant } from '../join/grant-store';
import { LoadingLayer } from './LoadingLayer';
import { gameUncreated, NoEditorStage, untilFirstBuild, untilCreated } from './no-editor';
import { useEntryHold } from './entry-hold';
import { EditPlayBar, GameEditWorkspace, useEditorFrameMode } from './EditWorkspace';
import { useEditConversation } from './useEditConversation';
import { useCreatorPlayEvents } from './creator-play-events';
import { gameLoadActivity } from './load-analytics';
import { useLoadingAudio } from './use-loading-audio';
import { useGamePreferenceActions } from './game-preferences';
import { useAwayPause, useEarlyAwayHold } from './away-pause';
import { PlatformHud } from './PlatformHud';
import { frameSaveScope, playSaveScope, useSaveBranchScope } from './save-branch';
import { usePlayerSaves } from './use-player-saves';
import { useImportedSaveRestart } from './use-imported-save-restart';
import { useFinalNativeCheckpoint, useLeaveRoom, useReloadWhenSolo, useReturnToRoot } from './leave-save';
import { roomInviteIdentity, useCloseMenuAfterCheckpoint, useRoomInviteActivation } from './save-navigation';
import { useSaveAwareMode } from './save-mode';
import { roomFacts } from './room-facts';
import { replacePlayDocument, takeReloadedPlayId, trackPlayDocument } from './play-document';
import { recordPlay } from './recordPlay';
import { selectStartupSave, type StartupSaveOptions } from './startup-save';
import { captureSnapshot, failSnapshotOpen, markSnapshotOpen } from './play-snapshot';
import { useSnapshotShareAction } from './use-snapshot-share-action';
import { usePlayTelemetry } from './play-telemetry';
import { restartSnapshot, useStableLaunchSnapshot } from './launch-snapshot';
import { getRunningReleaseId } from './published-release';
import { useReadyBuild } from './use-ready-build';
import { UpdateIndicator } from './UpdateIndicator';
import { GameExtras, gameExtraElements, type GameExtraProps } from './extras';
import './game.css';
import './game-prototype.css';
import { useCapability, useCreatorCapability } from '../../lib/api/capability';

const initialFrameState: GameFrameState = { bridgeState: 'connecting', dropped: 0 };

type GameTestState = {
  bridgeState: GameFrameState['bridgeState'];
  errorCode?: string;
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

const LOADING_LOGO_REFRESH_MS = 5000;

function snapshotAccessDenied(error: unknown): boolean {
  return error instanceof ApiError && [401, 403, 404].includes(error.status);
}

export function GameScreen({
  holdingList = false,
  onEntryReady,
}: { holdingList?: boolean; onEntryReady?: (result: 'ready' | 'denied') => void } = {}) {
  const creatorCapability = useCreatorCapability();
  const account = useCapability();
  const queryClient = useQueryClient();
  const { gameId = '' } = useParams();
  const { pathname } = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const isSlice = searchParams.get('slice') === '1';
  const navigate = useNavigate();
  const { open: menuOpen, globalOpen, setOpen: setMenuOpen, setMoreHost, setCloseLocked } = useGameMenu();
  const branch = searchParams.get('v')?.trim() || 'main';
  const roomId = searchParams.get('room')?.trim() || undefined;
  const location = useLocation();
  /* The play check walks screens from the title, so its reloads must not restore what it just played. */
  const freshStart = searchParams.has('test') && searchParams.has('fresh');
  const scenario = searchParams.get('scenario');
  const openScene = searchParams.get('scene') || null;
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
  /** Only a confirmed restore on this frame attempt counts as landing at the snapshot. */
  const [snapshotLoaded, setSnapshotLoaded] = useState<{ id: string; generation: number }>();
  const isGameRoute = useMatch('/g/:gameId') !== null;
  const isGameRouteRef = useRef(isGameRoute);
  isGameRouteRef.current = isGameRoute;
  const isScopeRoute = useMatch('/g/:gameId/assets/scope') !== null;
  const wantsEdit = searchParams.get('mode') === 'edit';
  const [frameState, setFrameState] = useState(initialFrameState);
  const externalGame = frameState.manifest?.capabilities.includes('external-game') === true;
  const snapshotsUnavailable = frameState.manifest?.capabilities.includes('no-snapshot') === true;
  const declaredControls = (frameState.manifest as typeof frameState.manifest & { controls?: unknown[] })?.controls;
  const declaresPanels = !!(frameState.manifest?.editorPanels?.length || frameState.manifest?.editorCategories?.length);
  const hasDeclaredEditor =
    !!frameState.manifest?.palette?.items.length ||
    !!frameState.manifest?.palette?.categories.length ||
    !!frameState.manifest?.tools?.length ||
    !!declaredControls?.length ||
    !!frameState.manifest?.editorCategories ||
    declaresPanels;
  const externalEmptyEditor = externalGame && !hasDeclaredEditor;
  // The game's own first frame; a scene playtest also waits for its scene below (`gameShown`).
  const frameShown = frameState.load?.done === true && frameState.firstFrame === true;
  const enteredForPlay = useRef(searchParams.get('mode') === 'play');
  const gamesOrigin = import.meta.env.VITE_GAMES_ORIGIN ?? 'http://127.0.0.1:10000';
  const { data: session, isPending: sessionPending } = useSession();
  const playerId = session?.user?.id ?? '';
  /* Set once the coming-soon decision is made below; only that page polls for the creation and the first build. */
  const awaitingEditor = useRef(false);
  const game = useQuery({
    queryKey: ['game', gameId, session?.user?.id, session?.session?.id],
    queryFn: () => getGame(gameId),
    enabled: gameId !== '',
    // Entry waits for fresh access data even when the last visit left a fresh cache entry.
    refetchOnMount: 'always',
    refetchInterval: (query) => untilCreated(awaitingEditor.current, query.state.data),
  });
  // A loading-art refresh can fail without changing the active frame's access or build.
  const hasPendingLogo = game.isFetchedAfterMount && !game.isError && game.data?.logoStatus === 'pending';
  const loadingArt = useQuery({
    queryKey: ['game-loading-art', gameId, session?.user?.id, session?.session?.id],
    queryFn: () => getGame(gameId),
    enabled: hasPendingLogo && isGameRoute && !wantsEdit && !frameShown && frameState.bridgeState !== 'error',
    initialData: null,
    staleTime: LOADING_LOGO_REFRESH_MS,
    gcTime: 0,
    retry: false,
    refetchInterval: ({ state }) =>
      !state.data || state.data.logoStatus === 'pending' ? LOADING_LOGO_REFRESH_MS : false,
  });
  const me = useAdminMe(Boolean(session));
  const canCreate = creatorCapability && me.data?.capability === 'creator';
  const verified =
    Boolean(session?.user?.id) && !me.isError && me.attested !== false && me.data?.user?.id === session?.user?.id;
  const canEdit = canCreate && verified && game.isFetchedAfterMount && !game.isError && game.data?.canEdit === true;
  const isAdmin =
    canCreate && verified && (me.data?.platformRole === 'admin' || me.data?.platformRole === 'maintainer');
  const canInspect = canEdit || isAdmin || (verified && me.data?.platformRole === 'qa');
  const canCaptureDraft = canEdit || (verified && me.data?.platformRole === 'qa');
  const roomGrant = useJoinGrant((state) =>
    state.value?.roomId === roomId && state.value?.pin.gameId === gameId ? state.value : undefined,
  );
  const linkedBuild = roomGrant?.pin.buildId ?? (canInspect || snapshotId !== undefined ? requestedBuild : undefined);
  const pinnedSnapshot = snapshotId !== undefined && linkedBuild !== undefined;
  const isolatedSnapshot = pinnedSnapshot && !isSlice && roomId === undefined;
  const invalidSnapshotLink = snapshotId !== undefined && !isolatedSnapshot;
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
  const mode: 'play' | 'edit' = canCreate && wantsEdit && (canEdit || roomPeer) ? 'edit' : 'play';
  const sceneSelection =
    canEdit && roomId === undefined && scenario === null && searchParams.get('scenes') !== 'fixture' ? openScene : null;
  const modeRef = useRef(mode);
  modeRef.current = mode;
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
  const publishedSlice = isSlice && requestedBuild === undefined && !!scenario && enteredForPlay.current && !wantsEdit;
  /* Switching phases in an attached room must keep using the same design query and running iframe. */
  const publicPlay =
    (roomGrant?.initialPhase ? roomGrant.initialPhase === 'playing' : enteredForPlay.current && !wantsEdit) &&
    branch === 'main' &&
    requestedBuild === undefined &&
    (!isSlice || publishedSlice);
  const launchScope = JSON.stringify([
    gameId,
    session?.user?.id,
    session?.session?.id,
    canInspect,
    ...(publishedSlice ? ['published-scenario'] : []),
  ]);
  /* The games list already holds this game's art, so the loading screen never waits on the game request. */
  const listedGame = useMemo(() => {
    const role = verified ? me.data?.capability : undefined;
    if (!role) return undefined;
    const key = ['games', session?.user?.id, role];
    const state = queryClient.getQueryState(key);
    if (role === 'player' && (state?.fetchStatus === 'fetching' || state?.status === 'error')) return undefined;
    return queryClient.getQueryData<GameSummary[]>(key)?.find((item) => item.id === gameId);
  }, [queryClient, gameId, verified, me.data?.capability, session?.user?.id]);
  const designAccessReady =
    !accessPending && (!!game.data || game.isError) && !!me.data && me.attested !== false && !me.isError;
  const designKey = [
    'design',
    gameId,
    branch,
    session?.user?.id,
    session?.session?.id,
    canEdit,
    isAdmin || (verified && me.data?.platformRole === 'qa'),
    ...(publishedSlice ? ['published-scenario'] : publicPlay && canInspect ? ['public-play'] : []),
  ];
  const loadDesign = async () => {
    if (canInspect && !publicPlay) return { snapshot: await getDesignSnapshot(gameId, branch), release: undefined };
    const release = await getOptionalPublished(gameId);
    if (!release.available && publishedSlice) throw new Error('not_published');
    if (canInspect && !release.available) return { snapshot: await getDesignSnapshot(gameId, branch), release };
    if (!release.available)
      return { snapshot: { ...(await getDesignSnapshot(gameId, 'main')), legacy: true }, release };
    if (!release.modified || !release.value.buildId) throw new Error('not_published');
    return { snapshot: await getBuildDesign(gameId, publicPlay ? release.value : release.value.buildId), release };
  };
  const design = useQuery({
    queryKey: designKey,
    queryFn: loadDesign,
    enabled: gameId !== '' && designAccessReady,
    /* An editor waiting for its game's first build checks for it, so it opens by itself once the build lands. */
    refetchInterval: (query) => untilFirstBuild(awaitingEditor.current, query.state.data?.snapshot.buildId),
    ...(publishedSlice ? { staleTime: 0, refetchOnMount: 'always' as const } : {}),
  });
  const branches = useBranches(gameId === '' || !verified ? null : gameId);
  // Games open with the branch id in `v`; job admission only takes the canonical name of the main branch.
  const jobBranch = jobBranchName(branch, branches.data);
  const agentEditDisabledReason = jobBranch === 'main' ? undefined : AGENT_EDITS_REQUIRE_MAIN;
  const containerRef = useRef<HTMLDivElement>(null);
  const [stageElement, setStageElement] = useState<HTMLDivElement | null>(null);
  const frameRef = useRef<GameFrameController | undefined>(undefined);
  const frameFaults = useRef({ count: 0 });
  const frameReleaseId = useRef<string | undefined>(undefined);
  const frameBuildId = useRef<string | undefined>(undefined);
  const frameCapture = useRef<
    { frame: GameFrameController; permit?: string; scenario?: { name: string; seed?: number } } | undefined
  >(undefined);
  const frameMountedInEditor = useRef<GameFrameController | undefined>(undefined);
  useEffect(
    () => registerReportCapture(gameId, () => frameRef.current?.captureReport?.() ?? Promise.resolve(undefined)),
    [gameId],
  );
  const awayHold = useRef(false);
  const requestEarlyRoomPause = useRef<() => void>(() => {});
  const [mountedFrame, setMountedFrame] = useState<{ controller: GameFrameController; recordsPlayEvents: boolean }>();
  const frameController = mountedFrame?.controller;
  const [sceneFrame, setSceneFrame] = useState<{
    frame: GameFrameController;
    head: SceneHead;
    status: 'loading' | 'loaded' | 'failed';
  }>();
  const resetSceneFrame = useRef(false);
  const [scenePlaytest, setScenePlaytest] = useState<{ gameId: string; head: SceneHead }>();
  const playtestHead =
    mode === 'play' && scenePlaytest?.gameId === gameId && scenePlaytest.head.doc.scene === sceneSelection
      ? scenePlaytest.head
      : undefined;
  const playingScene = sceneFrame !== undefined && sceneFrame.frame === frameController;
  const scenePreviewActive = playingScene || playtestHead !== undefined || resetSceneFrame.current;
  const isolatedPlay = isSlice || scenePreviewActive;
  const awaySaveIsolated = Boolean(freshStart || isolatedPlay || snapshotId || scenario);
  useEarlyAwayHold(
    mode === 'play' && !isSlice,
    !awaySaveIsolated && roomId === undefined ? gameId : '',
    awayHold,
    () => {
      if (scenePreviewActive && roomId === undefined) frameRef.current?.pause();
      setMenuOpen(true);
      if (roomId !== undefined) {
        requestEarlyRoomPause.current();
        setCloseLocked(true);
      }
    },
    playerId,
  );
  const entryWasHeld = useRef(holdingList);
  const holdingListRef = useRef(holdingList);
  holdingListRef.current = holdingList;
  const [savedScene, setSavedScene] = useState<{ gameId: string; scene: string | null; head: SceneHead | null }>();
  const [sceneReadAttempt, setSceneReadAttempt] = useState(0);
  const [savingScene, setSavingScene] = useState<{ gameId: string; scene: string | null }>();
  const onSceneSaving = useCallback(
    (saving: boolean) =>
      setSavingScene((current) => {
        if (saving) return { gameId, scene: openScene };
        return current?.gameId === gameId && current.scene === openScene ? undefined : current;
      }),
    [gameId, openScene],
  );
  const onSceneHead = useCallback(
    (head: SceneHead | null) => setSavedScene({ gameId, scene: openScene, head }),
    [gameId, openScene],
  );
  const editorSceneHead =
    mode === 'edit' && savedScene?.gameId === gameId && savedScene.scene === sceneSelection
      ? savedScene.head
      : undefined;
  const liveHead = playtestHead ?? editorSceneHead;
  const sceneLoading = frameState.bridgeState === 'ready' && frameState.sceneLoading === true;
  const selectedSceneStatus = playingScene && sceneFrame.head === liveHead ? sceneFrame.status : undefined;
  const scenePreviewFailed =
    mode === 'edit' &&
    sceneSelection !== null &&
    (frameState.bridgeState === 'error' || (sceneLoading && (liveHead === null || selectedSceneStatus === 'failed')));
  const [frameAttempt, setFrameAttempt] = useState(0);
  const snapshotGeneration = useRef(0);
  const snapshotResumeGeneration = useRef<number | undefined>(undefined);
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
  const [editorPlaying, setEditorPlaying] = useState(false); // Opens with Edit pressed, as on the board (not #2521's Play).
  // A new external preview can replace an editable build while a tool is still selected.
  const previewPlaying = editorPlaying || externalEmptyEditor;
  const arena = useArena(frameController, gameId, setEditorPlaying, editMenuOpen || !isGameRoute, roomId === undefined);
  const arenaRef = useRef(arena);
  arenaRef.current = arena;
  const [replayViewerOpen, setReplayViewerOpen] = useState(false);
  menuOpenRef.current = menuOpen;
  useEffect(() => {
    if (!previousMenuOpen.current && menuOpen)
      menuNeedsStart.current = mode === 'play' || (mode === 'edit' && previewPlaying);
    if (previousMenuOpen.current && !menuOpen) {
      if (
        (mode === 'play' || (mode === 'edit' && previewPlaying)) &&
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
  }, [previewPlaying, frameState.bridgeState, menuOpen, mode]);
  roomIdRef.current = roomId;
  const [canvasOptions, setCanvasOptions] = useState<{ prefab?: string; snap: SnapPrefs }>();
  const [panelMapOpen, setPanelMapOpen] = useState(false);
  const { jobs, ...conversation } = useEditConversation(
    gameId,
    jobBranch,
    canEdit,
    (canEdit || isAdmin) && me.data?.platformRole !== 'qa',
  );
  useEffect(() => setEditorPlaying(false), [gameId, mode]);
  const fallbackInFlight = useRef(false);
  const [adopted, setAdopted] = useState<{ gameId: string; branch: string; snapshot: DesignSnapshot }>();
  const [pendingBuild, setPendingBuild] = useState<{ snapshot: DesignSnapshot; report: ReapplyReport }>();
  const [publishedRelease, setPublishedRelease] = useState<PublishedRelease>();
  const [lastRunningRelease, setLastRunningRelease] = useState<PublishedRelease>();
  const releaseIdAtLaunch = useEffectEvent((buildId: string) =>
    getRunningReleaseId(gameId, buildId, design.data?.release, publishedRelease),
  );
  const [lastSaveAt, setLastSaveAt] = useState<string>();
  /* Outlives the watcher overlay (unmounted while playing); a new frame starts its game on the default follow camera. */
  const [watcherCamera, setWatcherCamera] = useState<'follow' | 'free'>('follow');
  const publishedBuild = design.data?.release?.available === true && design.data.release.modified;
  const updateGate = useRef({ scope: launchScope, opened: false });
  if (updateGate.current.scope !== launchScope) updateGate.current = { scope: launchScope, opened: false };
  const releaseUnchecked =
    publishedSlice && !updateGate.current.opened && (!design.isFetchedAfterMount || design.isError || !publishedBuild);
  const snapshotCandidate = releaseUnchecked
    ? undefined
    : canEdit && !publishedBuild && adopted?.gameId === gameId && adopted.branch === branch
      ? adopted.snapshot
      : design.data?.snapshot;
  const activeSnapshot = useStableLaunchSnapshot(launchScope, snapshotCandidate);
  if (activeSnapshot && !accessPending && (canInspect || !design.isFetching)) updateGate.current.opened = true;
  const unavailableSliceBuild =
    isSlice &&
    !canInspect &&
    requestedBuild !== undefined &&
    activeSnapshot !== undefined &&
    activeSnapshot.buildId !== requestedBuild;
  const noBuild = !pinnedSnapshot && activeSnapshot?.buildId === NO_BUILD_ID;
  /* No design loads without the account check, so a failed check must end the loading screen too (#3767). */
  const designLoadFailed = !pinnedSnapshot && (design.isError || me.isError) && activeSnapshot === undefined;
  const openingScene =
    mode === 'edit' &&
    sceneSelection !== null &&
    ((frameState.bridgeState === 'connecting' && !designLoadFailed) ||
      (sceneLoading &&
        ((savingScene?.gameId === gameId && savingScene.scene === sceneSelection) ||
          (!scenePreviewFailed && selectedSceneStatus !== 'loaded'))));
  const differentBuild =
    linkedBuild !== undefined && activeSnapshot !== undefined && linkedBuild !== activeSnapshot.buildId;
  const otherBuild = differentBuild || pinnedSnapshot;
  const linkedDesign = useQuery({
    queryKey: ['build-design', gameId, linkedBuild, launchScope, ...(snapshotId ? [snapshotId] : [])],
    queryFn: async () => {
      if (!pinnedSnapshot) return getBuildDesign(gameId, linkedBuild!);
      try {
        return await getBuildDesign(gameId, linkedBuild, snapshotId);
      } catch (error) {
        // Retain a denial in the query cache so a later network error cannot revive stale access.
        if (snapshotAccessDenied(error)) return null;
        throw error;
      }
    },
    enabled: gameId !== '' && otherBuild && !invalidSnapshotLink && (!pinnedSnapshot || designAccessReady),
    retry: false,
  });
  // A transient refetch failure keeps the existing snapshot design and isolated progress.
  const linkedDesignUnavailable =
    otherBuild &&
    (linkedDesign.data === null || (linkedDesign.isError && (!pinnedSnapshot || linkedDesign.data === undefined)));
  const linkedSnapshot = otherBuild ? (linkedDesign.data ?? undefined) : undefined;
  const frameSnapshot = pinnedSnapshot ? linkedSnapshot : activeSnapshot;
  /* The build the frame runs: saves, away state, extras and thumbnails belong to it, not to the branch head. */
  const runningBuildId = linkedSnapshot?.buildId ?? frameSnapshot?.buildId;
  const runningRelease = publishedRelease?.buildId === runningBuildId ? publishedRelease : undefined;
  useEffect(() => {
    if (runningRelease) setLastRunningRelease(runningRelease);
  }, [runningRelease]);
  /* Linked builds use their server-reported branch for saves, even when the URL names a different branch. */
  const {
    branch: saveBranch,
    unavailable: saveUnavailable,
    freeze: freezeSaveScope,
    reset: resetSaveScope,
  } = useSaveBranchScope({
    gameId,
    userId: session?.user?.id,
    branch: otherBuild ? linkedSnapshot?.branchId : branch,
    canInspect,
    branches: branches.data,
    isError: branches.isError,
  });
  const playerSaves = usePlayerSaves({
    userId: freshStart ? undefined : session?.user?.id,
    gameId,
    branch: saveBranch,
    buildId: runningBuildId,
    mode,
    wantsEdit,
    isSlice: isolatedPlay,
    snapshotId,
    scenario,
  });
  const isolatedFrame = !!(freshStart || isSlice || snapshotId || scenario || (noBuild && !linkedSnapshot));
  const frameScope = frameSaveScope(isolatedFrame, saveBranch, saveUnavailable, playerSaves);
  const saveAccount = verified && roomId === undefined && !freshStart ? session?.user?.email : undefined;
  const recoveryRestart = useImportedSaveRestart({
    scope: frameScope.saves,
    room: roomIdRef,
    canRestart: verified && mode === 'play' && !wantsEdit && !scenePreviewActive && !freshStart,
    onRestart: () => setFrameAttempt((attempt) => attempt + 1),
    onRestored: () => {
      if (document.visibilityState === 'hidden') return;
      suppressMenuStart.current = true;
      awayHold.current = menuOpenRef.current = false;
      setCloseLocked(false);
      setMenuOpen(false);
    },
  });
  const needsImportedSaveRestore =
    mode === 'play' &&
    roomId === undefined &&
    !freshStart &&
    frameScope.saves !== undefined &&
    frameController !== undefined &&
    frameMountedInEditor.current === frameController &&
    frameState.manifest?.saves === true &&
    frameState.manifest.importedSave !== undefined;
  useLayoutEffect(() => {
    // An editor frame booted without a player save. Restore it on a fresh play frame before attaching the HUD.
    if (needsImportedSaveRestore) setFrameAttempt((attempt) => attempt + 1);
  }, [needsImportedSaveRestore]);
  const shippedDesign = useQuery({
    queryKey: ['build-design', gameId, runningBuildId],
    queryFn: () => getBuildDesign(gameId, runningBuildId!),
    enabled: mode === 'edit' && declaresPanels && gameId !== '' && !!runningBuildId && runningBuildId !== NO_BUILD_ID,
    retry: false,
  });
  const previews = useQuery({
    queryKey: ['editor-previews', gameId],
    queryFn: () => getEditorPreviews(gameId),
    enabled: gameId !== '' && noBuild,
    refetchInterval: 30_000,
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
  }, [gameId, branch, frameSnapshot, linkedSnapshot, activePreview?.buildId, frameAttempt]);
  /* Retry once if the entry module, assets, or first-frame observer stalled on a busy host. */
  const [autoRetried, setAutoRetried] = useState(false);
  const autoRetrying =
    ['ready-timeout', 'first-frame-stalled', 'load-stalled'].includes(frameState.errorCode ?? '') && !autoRetried;
  useEffect(() => {
    if (!autoRetrying) return;
    setAutoRetried(true);
    setFrameAttempt((attempt) => attempt + 1);
  }, [autoRetrying]);
  /* A game with a build has an editor whatever its creation status says (a game without a repository still builds). */
  const uncreated = mode === 'edit' && noBuild && gameUncreated(game.data);
  const stage = useQuery({
    queryKey: ['editor-stage', gameId, jobBranch],
    queryFn: () => getEditorStage(gameId, jobBranch),
    enabled: gameId !== '' && noBuild && !waitingForPreview && !activePreview && !uncreated,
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
      ((noBuild && !waitingForPreview && !waitingForStage && !activePreview && !uncreated) ||
        (mode === 'edit' && (!!frameState.manifest?.capabilities.includes('scenery') || hasPaletteAssetIds))),
    retry: false,
    refetchInterval: noBuild && !activePreview ? 30_000 : false,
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
  /* Kevin 2026-12-20 (#3499): a game with nothing to edit yet (no build, preview, stage or scenery) shows coming soon. */
  const bareNoBuild = noBuild && !waitingForPreview && !activePreview && !waitingForStage && !activeStage;
  const noEditor = uncreated || (mode === 'edit' && bareNoBuild && scenerySource.data !== undefined && !hasScenery);
  awaitingEditor.current = noEditor;
  const wasmRuntime = linkedSnapshot
    ? linkedSnapshot.wasmRuntime
    : activeStage
      ? undefined
      : activePreview
        ? previewDesign.data?.wasmRuntime
        : activeSnapshot?.wasmRuntime;
  const isolated = window.crossOriginIsolated === true;
  const requestIsolation =
    wasmRuntime?.threads === true && !isolated && isGameRoute && !requestsIsolatedGameShell(pathname, searchParams);
  const playDocumentPending =
    !frameSnapshot || (otherBuild && !linkedSnapshot) || waitingForPreview || requestIsolation;
  // A new branch or build can reload the metadata during the same play entry.
  const playGameId = isGameRoute && mode === 'play' && loadedGameId === gameId ? loadedGameId : undefined;
  const playRequest = useRef<{ gameId: string; controller: AbortController; id: string; untrack: () => void }>(
    undefined,
  );
  useEffect(() => {
    if (playRequest.current?.gameId !== playGameId) playRequest.current = undefined;
    return () => {
      playRequest.current?.controller.abort();
      playRequest.current?.untrack();
    };
  }, [playGameId]);
  useEffect(() => {
    if (!playGameId || playDocumentPending || playRequest.current?.controller.signal.aborted === false) return;
    const controller = new AbortController();
    const id = playRequest.current?.id ?? takeReloadedPlayId() ?? crypto.randomUUID();
    playRequest.current = { gameId: playGameId, controller, id, untrack: trackPlayDocument(playGameId, id) };
    void recordPlay(playGameId, controller.signal, id)
      .then(() => queryClient.invalidateQueries({ queryKey: ['games'], refetchType: 'none' })) // read when next shown
      .catch(() => {});
  }, [playGameId, playDocumentPending, queryClient]);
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
  const published = pinnedSnapshot
    ? linkedSnapshot?.snapshotPublic === true
    : ((!canInspect || publishedBuild) &&
        !('legacy' in (design.data?.snapshot ?? {})) &&
        design.data?.snapshot.buildId === runningBuildId) ||
      runningRelease !== undefined;
  const build = published ? 'published' : 'draft';
  const recordAchievement = useEffectEvent((buildId: string, kind: GameEventKind, payload: unknown) => {
    if (kind !== 'achievement' || mode !== 'play' || !verified || isSlice || snapshotId) return;
    const releaseId = getRunningReleaseId(gameId, buildId, design.data?.release, publishedRelease);
    if (!releaseId) return;
    const update = parseAchievementUpdate(payload);
    if (update) void persistAchievement(gameId, releaseId, update).catch(() => undefined);
  });
  /* Scene grant preflight can recover to a newer release in regular play; a snapshot's grant stays on its build. */
  const needsSceneGrant =
    (!!snapshotId || build === 'published' || (verified && me.data?.platformRole === 'qa')) &&
    !!gameId &&
    !!runningBuildId &&
    runningBuildId !== NO_BUILD_ID;
  const sceneGrant = useQuery({
    queryKey: [
      'scene-grant',
      gameId,
      runningBuildId,
      snapshotId,
      session?.user?.id,
      session?.session?.id,
      frameAttempt,
    ],
    queryFn: async () => {
      try {
        return await (snapshotId
          ? requestSceneGrant(gameId, runningBuildId!, snapshotId)
          : requestSceneGrant(gameId, runningBuildId!));
      } catch (error) {
        if (!snapshotId && error instanceof ApiError && error.status === 404) {
          const rejectedDesign = queryClient.getQueryData(designKey);
          let timer: ReturnType<typeof setTimeout> | undefined;
          try {
            const refreshed = await Promise.race([
              loadDesign().catch(() => undefined),
              new Promise<undefined>((resolve) => {
                timer = setTimeout(() => resolve(undefined), 3_000);
              }),
            ]);
            if (refreshed)
              queryClient.setQueryData(designKey, (current: typeof refreshed | undefined) =>
                current === rejectedDesign && current?.snapshot.buildId === runningBuildId ? refreshed : undefined,
              );
          } finally {
            if (timer !== undefined) clearTimeout(timer);
          }
        }
        throw error;
      }
    },
    enabled: needsSceneGrant,
    networkMode: 'always',
    retry: false,
    staleTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const waitingForSceneGrant = needsSceneGrant && (sceneGrant.isPending || sceneGrant.isFetching);
  const regularSceneGrant = needsSceneGrant ? sceneGrant.data?.grant : undefined;
  const snapshotAccess = useQuery({
    queryKey: ['snapshot-artifact-access', launchScope, runningBuildId, snapshotId],
    queryFn: async () => {
      try {
        return (await requestArtifactAccess(gameId, runningBuildId!, snapshotId)).allowed;
      } catch (error) {
        // Cache a definitive denial so a later network error cannot revive the snapshot.
        if (snapshotAccessDenied(error)) return false;
        throw error;
      }
    },
    enabled: isolatedSnapshot && designAccessReady && runningBuildId !== undefined && runningBuildId !== NO_BUILD_ID,
    retry: false,
    staleTime: 60_000,
    refetchInterval: () => (document.hidden ? false : 60_000),
    refetchIntervalInBackground: true,
  });
  const snapshotAccessUnavailable =
    isolatedSnapshot &&
    (snapshotAccess.data === false || (snapshotAccess.isError && snapshotAccess.data === undefined));
  const snapshotAccessReady = !isolatedSnapshot || snapshotAccess.data === true;
  const snapshotLinkKey = JSON.stringify([launchScope, linkedBuild, snapshotId]);
  const snapshotRun = useRef({ key: snapshotLinkKey, restarted: false });
  if (snapshotRun.current.key !== snapshotLinkKey) snapshotRun.current = { key: snapshotLinkKey, restarted: false };
  const mayResumeSnapshot = useRef<() => boolean>(() => false);
  mayResumeSnapshot.current = () =>
    !menuOpenRef.current &&
    !globalOpen &&
    !awayHold.current &&
    document.visibilityState !== 'hidden' &&
    (mode === 'play' || (isGameRouteRef.current && editorPlaying));
  const resumeOrDeferSnapshot = useCallback((generation: number) => {
    const resume = mayResumeSnapshot.current();
    snapshotResumeGeneration.current = resume ? undefined : generation;
    return resume;
  }, []);
  const nativePalette = frameState.manifest?.palette;
  const nativePaletteEmpty = nativePalette !== undefined && nativePalette.items.length === 0;
  const fallback = useQuery({
    queryKey: ['editor-fallback', gameId],
    queryFn: () => getFallbackPalette(gameId),
    enabled: gameId !== '' && mode === 'edit' && nativePalette !== undefined && !externalGame,
    retry: false,
  });
  const fallbackActive = !externalGame && nativePaletteEmpty && fallback.isSuccess;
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
  const requestDesignChange = noBuild && !sidePreview && !externalGame;
  const requestOnly = fallbackActive || requestDesignChange;
  const designRequestDisabledReason = requestDesignChange ? agentEditDisabledReason : undefined;
  const placementDisabledReason = requestOnly ? agentEditDisabledReason : undefined;
  const editorManifest = useMemo(() => {
    if (!frameState.manifest) return undefined;
    const native = frameState.manifest;
    let manifest = native.palette
      ? { ...native, palette: annotateGeneratedPalette(native.palette, fallback.data?.palette) }
      : native;
    const buildId = activePreview?.buildId ?? runningBuildId;
    if (mode === 'edit' && buildId && (!noBuild || activePreview)) {
      const ticket = activePreview?.ticket;
      manifest = resolvePaletteThumbnails(manifest, gamesOrigin, gameId, buildId, !!activePreview, undefined, ticket);
    }
    /* These cards come from the app, so their pictures are not in the build. */
    return fallbackActive ? { ...manifest, palette: fallbackPalette } : manifest;
  }, [
    frameState.manifest,
    fallbackActive,
    fallbackPalette,
    fallback.data,
    activePreview,
    runningBuildId,
    build,
    noBuild,
    gamesOrigin,
    gameId,
    mode,
  ]);
  const submitEditRequest = useCallback(
    /** `onDone` hears whether the job was admitted. */
    (request: CreateJobRequest, onDone?: (sent: boolean) => void) => {
      if (request.branchId !== 'main') {
        pushToast(AGENT_EDITS_REQUIRE_MAIN);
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
    (doc: Hd2dDoc) =>
      new Promise<boolean>((resolve) => {
        let request: CreateJobRequest;
        try {
          request = hd2dSaveRequest(
            { gameId, branchId: jobBranch },
            { scene: searchParams.get('scene') ?? scenario ?? undefined, doc },
            `edit:${crypto.randomUUID()}`,
          );
        } catch {
          pushToast('This lighting is too large to save.');
          resolve(false);
          return;
        }
        submitEditRequest(request, resolve);
      }),
    [gameId, jobBranch, scenario, searchParams, submitEditRequest],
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
    (created: Parameters<typeof storeRoomGrant>[0], showLobby = false) => {
      storeRoomGrant(created);
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current);
          next.set('v', created.pin.branchId);
          next.set('room', created.roomId);
          return next;
        },
        { replace: true, ...(showLobby ? { state: { joinedRoom: created.roomId } } : {}) },
      );
    },
    [setSearchParams],
  );
  const roomBuildId = snapshotId ? undefined : runningBuildId;
  const room = useRoomRuntime({
    frame: roomGrant && roomGrant.pin.buildId !== frameBuildId.current ? undefined : frameController,
    roomId: snapshotId ? undefined : roomId,
    testMode: searchParams.has('test'),
    canInspect,
    gameId,
    branchId: branch,
    buildId: roomBuildId,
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
  const exitScenePlaytest = useCallback(() => {
    resetSceneFrame.current = true;
    setScenePlaytest(undefined);
    setSearchParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete('scene');
        next.delete('rev');
        return next;
      },
      { replace: true },
    );
  }, [setSearchParams]);
  const roomPausedRef = useRef(false);
  roomPausedRef.current = room.snapshot?.matchPause !== undefined;
  /* Leaving a room for the title remounts only once the URL has dropped the room, so the new game is a solo one. */
  const {
    checkpoint: persistNativeBeforeClose,
    finishClose: finishNativeClose,
    checkpointing,
    inProgress: checkpointInProgress,
  } = useFinalNativeCheckpoint({
    routeKey: useLocation().key,
    frame: frameRef,
    frameState,
    saves: playerSaves,
    mode,
    roomId,
    isSlice: isolatedPlay,
    snapshotId,
    scenario,
    freshStart,
    openMenu: setMenuOpen,
    lockMenu: setCloseLocked,
  });
  const reloadWhenSolo = useReloadWhenSolo(roomId, setFrameAttempt);
  const returnToRoot = useReturnToRoot({
    checkpoint: persistNativeBeforeClose,
    finishClose: finishNativeClose,
    suppressMenuStart,
    setMenuOpen,
    resetSaveScope,
    roomId: roomIdRef,
    roomSession: roomSessionRef,
    reloadWhenSolo,
    setSearchParams,
    setFrameAttempt,
    exitScenePlaytest: playtestHead ? exitScenePlaytest : undefined,
  });
  const returnToRootRef = useRef(returnToRoot);
  returnToRootRef.current = returnToRoot;
  const wasMatchPaused = useRef(false);
  useEffect(() => {
    const paused = room.snapshot?.matchPause !== undefined;
    if (wasMatchPaused.current && !paused && !awayHold.current) setMenuOpen(false);
    wasMatchPaused.current = paused;
  }, [room.snapshot?.matchPause, setMenuOpen]);
  const requestRoomPause = useMenuRoomPause({ menuOpen: menuOpen || globalOpen, mode, roomId, room, location });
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
  const prepareFrame = () => {
    const container = containerRef.current;
    const generation = ++snapshotGeneration.current;
    delete window.__ogmSnapshot;
    if (container === null || gameId === '') return;
    if (snapshotId && invalidSnapshotLink) {
      failSnapshotOpen(snapshotId);
      setFrameState({ bridgeState: 'error', dropped: 0 });
      return;
    }
    if (
      mode === 'play' &&
      !wantsEdit &&
      session?.user?.id &&
      !isolatedFrame &&
      !frameScope.branch &&
      !frameScope.unavailable
    )
      return;
    if (unavailableSliceBuild) {
      setFrameState({ bridgeState: 'error', dropped: 0 });
      return;
    }
    if (linkedDesignUnavailable) {
      if (snapshotId) failSnapshotOpen(snapshotId);
      setFrameState({ bridgeState: 'error', dropped: 0 });
      return;
    }
    if (otherBuild && linkedSnapshot === undefined) return;
    const snapshot = linkedSnapshot ?? restartSnapshot(frameSnapshot, editorShell && sessionStore?.getState());
    if (snapshot === undefined) return;
    /* A linked build plays as it was built: no request-only preview, stage or scenery stands in for it. */
    const framePreview = linkedSnapshot ? undefined : activePreview;
    const frameStage = linkedSnapshot ? undefined : activeStage;
    if (waitingForSceneGrant) return;
    if (snapshotAccessUnavailable) {
      if (snapshotId) failSnapshotOpen(snapshotId);
      setFrameState({ bridgeState: 'error', dropped: 0 });
      return;
    }
    if (!snapshotAccessReady) return;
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
    if (
      mode === 'play' &&
      !isSlice &&
      !snapshotId &&
      !scenario &&
      !frameStage &&
      !framePreview &&
      snapshot.buildId !== NO_BUILD_ID &&
      frameScope.unavailable &&
      !frameScope.branch
    )
      freezeSaveScope();
    setFrameState(initialFrameState);
    if (sceneSelection === null) resetSceneFrame.current = false;
    // A snapshot without an explicit scenario seed uses the SDK's default for that scenario.
    const replayEnabled =
      !isSlice &&
      roomId === undefined &&
      !framePreview &&
      !(snapshotId && scenario && requestedReplaySeed === undefined);
    const replayFrameSeed = replayEnabled ? replaySeed : undefined;
    const frameSeed = replayFrameSeed === undefined ? seed : String(replayFrameSeed);
    const params =
      scenario === null && frameSeed === null
        ? undefined
        : { ...(scenario === null ? {} : { scenario }), ...(frameSeed === null ? {} : { seed: frameSeed }) };
    return { container, generation, snapshot, framePreview, frameStage, replayEnabled, replayFrameSeed, params };
  };
  type PreparedFrame = NonNullable<ReturnType<typeof prepareFrame>>;
  const createFrame = (
    { container, generation, snapshot, framePreview, frameStage, replayEnabled, params }: PreparedFrame,
    faults: { count: number },
    startup: StartupSaveOptions,
  ): GameFrameController => {
    const recordReplay = mode === 'play' && replayEnabled;
    const enableReplay = mode === 'edit' && replayEnabled;
    return frameStage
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
            buildId: framePreview?.buildId ?? snapshot.buildId,
            authenticatedAssets: true,
            ...(framePreview ? { preview: true } : {}),
            ...(framePreview ? { previewTicket: framePreview.ticket } : {}),
            ...(isolatedSnapshot ? { snapshotId } : {}),
            ...(regularSceneGrant && !framePreview ? { sceneGrant: regularSceneGrant } : {}),
            ...(needsSceneGrant && !framePreview ? { refreshSceneGrant: true } : {}),
            mode: mode === 'edit' ? 'play' : mode,
            ...(isolated ? { wasmThreads: true } : {}),
            ...(recordReplay || enableReplay ? { replay: { seed: replaySeed } } : {}),
            gateEntryAudio: holdingListRef.current || entryWasHeld.current,
            ...(params ? { params } : {}),
            ...(isolatedSnapshot ? { canResume: () => resumeOrDeferSnapshot(generation) } : {}),
            ...startup,
            design: framePreview ? previewDesign.data! : snapshot,
            build,
            onState: setFrameState,
            onSaveWrite: () => setLastSaveAt(new Date().toISOString()),
            onEvent: (kind, payload) => {
              if (
                build === 'published' &&
                !framePreview &&
                !isSlice &&
                !snapshotId &&
                snapshotGeneration.current === generation
              )
                recordAchievement(snapshot.buildId, kind, payload);
            },
            onFault: (fault) => {
              faults.count += 1;
              reportFault(fault);
            },
            canHandleGamepadStart: () => modeRef.current === 'play',
            isHostMenuOpen: () => editMenuOpenRef.current,
            onPauseRequest: () => {
              if (editMenuOpenRef.current || roomPausedRef.current) return;
              editMenuOpenRef.current = true;
              setMenuOpen(true);
            },
            allowGamepadBack: () => !editMenuOpenRef.current && !roomPausedRef.current,
            onRootRequest: () => void returnToRootRef.current(),
            roomRequests: !isolatedFrame && !framePreview && roomBuildId === snapshot.buildId,
            onRoomMessage: room.handleGameMessage,
            onLoadDone: (measurement) => reportGameLoad(measurement, 'ok'),
            onLoadStalled: (measurement) => reportGameLoad(measurement, 'fail'),
            onAudioStart: () => setAudioStartedAttempt(frameAttempt),
          });
  };
  const finishFrame = (
    controller: GameFrameController,
    { generation, snapshot, framePreview, replayFrameSeed }: PreparedFrame,
    cancelRecovery?: () => void,
  ) => {
    if (mode === 'edit') {
      frameMountedInEditor.current = controller;
      controller.setEditorMusicMuted?.(true, loadGameSettings(gameId));
    }
    frameRef.current = controller;
    frameReleaseId.current = framePreview || linkedSnapshot ? undefined : releaseIdAtLaunch(snapshot.buildId);
    playerSaves?.setReleaseId(frameReleaseId.current);
    frameBuildId.current = snapshot.buildId;
    frameCapture.current = {
      frame: controller,
      permit: linkedSnapshot?.snapshotPermit ?? snapshotCandidate?.snapshotPermit,
      scenario: scenario ? { name: scenario, seed: replayFrameSeed ?? requestedReplaySeed } : undefined,
    };
    const reportBuildId = framePreview?.buildId ?? snapshot.buildId;
    setBugContext({ gameId, buildHash: reportBuildId });
    setMountedFrame({ controller, recordsPlayEvents: !isSlice && !snapshotId && snapshot.buildId !== NO_BUILD_ID });
    setWatcherCamera('follow');
    return () => {
      cancelRecovery?.();
      if (snapshotGeneration.current === generation) {
        snapshotGeneration.current += 1;
        delete window.__ogmSnapshot;
      }
      controller.dispose();
      const context = bugContext();
      if (context.gameId === gameId && context.buildHash === reportBuildId) setBugContext({});
      if (frameRef.current === controller) {
        frameRef.current = undefined;
        frameBuildId.current = undefined;
      }
      setSceneFrame((current) => (current?.frame === controller ? undefined : current));
      if (frameCapture.current?.frame === controller) frameCapture.current = undefined;
      setMountedFrame((current) => (current?.controller === controller ? undefined : current));
      if (frameMountedInEditor.current === controller) frameMountedInEditor.current = undefined;
    };
  };

  const mountPreparedFrame = (prepared: PreparedFrame) => {
    const { snapshot, framePreview, generation } = prepared;
    if (wasmRuntime) {
      const missing = missingWasmRequirement(wasmRuntime, globalThis, { checkIsolation: !requestIsolation });
      if (missing) {
        setFrameState({ bridgeState: 'error', dropped: 0, errorCode: 'runtime-unsupported', error: missing });
        return;
      }
      if (requestIsolation) {
        const url = new URL(window.location.href);
        url.pathname = `/g/${encodeURIComponent(gameId)}`;
        url.searchParams.set(WASM_THREADS_PARAM, '1');
        replacePlayDocument(url, playRequest.current?.id);
        return;
      }
    }
    const faults = { count: 0 };
    frameFaults.current = faults;
    const recovery = !framePreview && !prepared.frameStage ? recoveryRestart.take() : undefined;
    const restoreOnStart =
      mode === 'play' &&
      playtestHead === undefined &&
      !isSlice &&
      scenario === null &&
      snapshotId === undefined &&
      roomId === undefined &&
      !framePreview &&
      !skipRestore.current &&
      !freshStart;
    const openSnapshot =
      isolatedSnapshot && playtestHead === undefined && !framePreview && !snapshotRun.current.restarted
        ? snapshotId
        : undefined;
    const startup = selectStartupSave({
      scope: { ...frameScope, gameId, playerId, buildId: snapshot.buildId, branch: frameScope.branch ?? branch },
      room: roomIdRef,
      menu: menuOpenRef,
      awayHold,
      openMenu: () => setMenuOpen(true),
      reportError: reportRestoreError,
      recover: recovery?.options,
      restorePlayer: restoreOnStart,
      snapshotId: openSnapshot,
      onSnapshotRestored: (id) => {
        if (snapshotGeneration.current !== generation) return;
        if (window.__ogmSnapshot?.id === id) delete window.__ogmSnapshot;
        setSnapshotLoaded({ id, generation });
      },
    });
    skipRestore.current = false;
    let controller: GameFrameController;
    try {
      controller = createFrame(prepared, faults, startup);
    } catch {
      recovery?.dispose();
      setFrameState({ bridgeState: 'error', dropped: 0 });
      return;
    }
    return finishFrame(controller, prepared, recovery?.dispose);
  };
  useEffect(() => {
    const prepared = prepareFrame();
    if (prepared) return mountPreparedFrame(prepared);
  }, [
    frameSnapshot,
    unavailableSliceBuild,
    isSlice,
    accessPending,
    branch,
    build,
    needsSceneGrant,
    waitingForSceneGrant,
    regularSceneGrant,
    frameAttempt,
    freshStart,
    gameId,
    gamesOrigin,
    playerId,
    isolated,
    requestIsolation,
    wasmRuntime,
    scenario,
    seed,
    snapshotId,
    snapshotAccessReady,
    snapshotAccessUnavailable,
    isolatedSnapshot,
    invalidSnapshotLink,
    resumeOrDeferSnapshot,
    reportGameLoad,
    room.handleGameMessage,
    previewSource,
    previewSourceError,
    waitingForPreview,
    waitingForStage,
    waitingForScenery,
    activeStage,
    activePreview?.buildId,
    activePreview?.ticket,
    previewDesign.data,
    otherBuild,
    linkedDesignUnavailable,
    linkedSnapshot,
    frameScope.saves,
    session?.user?.id,
    frameScope.branch,
    frameScope.unavailable,
    isolatedFrame,
    freezeSaveScope,
  ]);
  /*
   * Loading music (#1668): the game's own loading track, or the title music, plays while the game loads. Where the app
   * plays the game's sound (iPhone, iPad) it crossfades into the game's first sound; elsewhere, or when the game stays
   * silent, it fades out once the game is on screen.
   */
  const firstFrame = frameState.firstFrame && (!playtestHead || selectedSceneStatus === 'loaded');
  const gameShown = frameState.load?.done === true && firstFrame === true;
  useLoadingAudio({
    holdingList,
    entryWasHeld,
    frameController,
    gameShown,
    noBuild,
    activeStage,
    frameState,
    wantsEdit,
    accessPending,
    accessFailed,
    mode,
    gameAudioStarted: audioStartedAttempt === frameAttempt,
    loadingMusicUrl: (game.data ?? listedGame)?.loadingMusicUrl ?? null,
  });
  const arenaMenuHeld = arena.playing && editMenuOpen && roomId === undefined;
  useEditorFrameMode(frameController, mode, previewPlaying && isGameRoute && !arenaMenuHeld, arena.active);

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
    if (!snapshotId || !frameController || frameState.bridgeState !== 'ready') return;
    const resume = () => {
      if (
        frameRef.current !== frameController ||
        snapshotResumeGeneration.current !== snapshotGeneration.current ||
        !mayResumeSnapshot.current()
      )
        return;
      snapshotResumeGeneration.current = undefined;
      frameController.resume();
    };
    resume();
    document.addEventListener('visibilitychange', resume);
    return () => document.removeEventListener('visibilitychange', resume);
  }, [editorPlaying, frameController, frameState.bridgeState, globalOpen, isGameRoute, menuOpen, mode, snapshotId]);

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
      if (!menuOpenRef.current && !awayHold.current && !checkpointInProgress.current) frameController.resume();
    };
  }, [frameController, globalOpen, mode, roomId]);

  useEffect(() => {
    if (mode !== 'edit' || room.snapshot?.role !== 'peer' || room.snapshot.phase !== 'editing') return;
    frameController?.camera(watcherCamera);
  }, [frameController, mode, room.snapshot?.phase, room.snapshot?.role, watcherCamera]);

  const { sessionStore, sessionView, editStartup } = useEditorSession({
    gameId,
    branch,
    mode,
    role: room.snapshot?.role,
    /* A linked build is shown read-only: no branch lease, so the head design never replaces it in the frame. */
    activeSnapshot: otherBuild ? undefined : activeSnapshot,
    requestOnlySnapshot: otherBuild ? linkedSnapshot : requestOnlySnapshot,
    previewOnly: otherBuild ? false : sidePreview,
    source: otherBuild ? undefined : previewSource,
    frameRef,
    setAdopted,
  });

  const propertyBaseline = useEditorBaseline(
    gameId,
    branch,
    sessionView?.headRev,
    mode === 'edit' && declaresPanels && !!sessionView && !sessionView.ephemeral && !sessionView.readOnly,
  );
  const baselineReady =
    !!sessionView &&
    (sessionView.ephemeral || sessionView.readOnly || propertyBaseline.data?.rev === sessionView.headRev);

  const testState: GameTestState = {
    bridgeState: frameState.bridgeState,
    errorCode: frameState.errorCode,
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

  const signedIn = session?.user?.id !== undefined;
  const playScope = playSaveScope(saveBranch, saveUnavailable, frameState.manifest?.saves, signedIn && !isolatedFrame);
  const setMode = useCallback(
    (nextMode: 'play' | 'edit') => {
      if (mode === nextMode) return;
      /* A room starts in its editing phase and the room layer follows the phase, but only an account that can open
         edit mode (as `mode` below decides) may follow it there. `?mode=edit` is a creator page: a player who hosted
         or joined a room was sent to the games list by the router; a creator hosting a game it cannot edit swapped
         `mode=edit` and `mode=play` with the access effect thousands of times (open-games #1528, 2026-12-10). */
      if (nextMode === 'edit' && !(canCreate && (canEdit || roomPeer))) return;
      const next = new URLSearchParams(searchParams);
      next.set('mode', nextMode);
      if (nextMode === 'play' && scenePreviewFailed) {
        next.delete('scene');
        next.delete('rev');
        resetSceneFrame.current = true;
      }
      setScenePlaytest(
        nextMode === 'play' && !scenePreviewFailed && selectedSceneStatus === 'loaded' && liveHead
          ? { gameId, head: liveHead }
          : undefined,
      );
      setSearchParams(next, { replace: true });
    },
    [
      canCreate,
      canEdit,
      gameId,
      liveHead,
      mode,
      roomPeer,
      scenePreviewFailed,
      searchParams,
      selectedSceneStatus,
      setSearchParams,
    ],
  );
  const { requestMode, requestRoomMode } = useSaveAwareMode({
    mode,
    canEdit,
    openingScene,
    role: room.snapshot?.role,
    phase: room.snapshot?.phase,
    session: room.session,
    arena,
    checkpoint: persistNativeBeforeClose,
    setMode,
    setMenuOpen,
    suppressMenuStart,
    scopePending: playScope.pending,
    freezeScope: playScope.freeze ? freezeSaveScope : undefined,
  });
  const usesShell = useMemo(() => usesEditorShell(frameState.manifest), [frameState.manifest]);
  const playFromEditor = useCallback(() => {
    const currentArena = arenaRef.current;
    if (currentArena.pending > 0 || currentArena.recoveryRequired) return;
    if (currentArena.active && !currentArena.playing) currentArena.play(usesShell);
    /* Editor v2 plays an open scene where it is, so Edit goes straight back to it. */
    else if (sceneSelection !== null && usesShell) setEditorPlaying(true);
    else if (editorPlaying || (sceneSelection !== null && (sceneLoading || scenePreviewFailed)))
      void requestMode('play');
    else setEditorPlaying(true);
  }, [editorPlaying, requestMode, sceneLoading, scenePreviewFailed, sceneSelection, usesShell]);
  const leaveRoom = useLeaveRoom(persistNativeBeforeClose, room.session, frameRef, navigate, finishNativeClose);
  const ownsGame = Boolean(canCreate && session && game.data && game.data.ownerId === session.user?.id);
  const filesBugAsOwner = ownsGame && room.snapshot?.role !== 'peer' && jobBranch === 'main';
  const creatorId = canCreate && verified && me.data?.platformRole !== 'qa' ? session?.user.id : undefined;
  const bugDictationOwner = useMemo(() => (creatorId ? { gameId, creatorId } : undefined), [gameId, creatorId]);
  const bugVersion =
    runningRelease?.version ??
    (lastRunningRelease?.buildId === runningBuildId ? lastRunningRelease?.version : undefined);
  const canCaptureSnapshot = !snapshotsUnavailable && !frameState.manifest?.importedSave;
  const keepMoment = useCallback(
    async (name: string, options?: { omitThumbnail?: boolean; signal?: AbortSignal }): Promise<string> => {
      const frame = frameRef.current;
      if (
        !canCaptureSnapshot ||
        roomIdRef.current !== undefined ||
        !frame?.captureSave ||
        !frame.captureDesign ||
        frame === sceneFrame?.frame ||
        playtestHead !== undefined ||
        resetSceneFrame.current ||
        runningBuildId === undefined ||
        runningBuildId === NO_BUILD_ID
      )
        throw new Error('snapshot_unavailable');
      const design = frame.captureDesign();
      if (design.buildId !== runningBuildId) throw new Error('snapshot_unavailable');
      const designVersion = frame.captureDesignVersion?.();
      const context = frameCapture.current?.frame === frame ? frameCapture.current : undefined;
      return captureSnapshot({
        gameId,
        buildId: runningBuildId,
        name,
        scenario: context?.scenario,
        ...(context?.permit && (canCaptureDraft || !snapshotId) ? { snapshotPermit: context.permit } : {}),
        ...options,
        capture: async () => {
          const save = await frame.captureSave!();
          const after = frame.captureDesign?.();
          if (
            frameRef.current !== frame ||
            roomIdRef.current !== undefined ||
            !after ||
            frame.captureDesignVersion?.() !== designVersion ||
            after.rev !== design.rev ||
            after.buildId !== design.buildId ||
            JSON.stringify(after.doc) !== JSON.stringify(design.doc)
          )
            throw new Error('snapshot_design_changed');
          return save;
        },
        ...(snapshotId ? { sourceSnapshotId: snapshotId } : {}),
        ...(canCaptureDraft
          ? {
              editorDesign: { rev: design.rev, doc: design.doc, buildId: runningBuildId },
            }
          : {}),
        ...(!canCaptureDraft && !snapshotId
          ? {
              playingDesign: { rev: design.rev, doc: design.doc, buildId: runningBuildId },
            }
          : {}),
      });
    },
    [canCaptureDraft, canCaptureSnapshot, gameId, playtestHead, runningBuildId, sceneFrame, snapshotId],
  );
  const readBugLog = useCallback(
    () => bugLog({ gameId, buildId: runningBuildId, mode, frame: frameState }),
    [frameState, gameId, mode, runningBuildId],
  );
  const bugScope = JSON.stringify([gameId, session?.user?.id, session?.session?.id]);
  const mayRepairBug = ownsGame && room.snapshot?.role !== 'peer';
  const currentBugDetails = { gameId, scope: bugScope, branch, mayRepair: mayRepairBug, runningBuildId, readBugLog };
  const bugDetails = useRef(currentBugDetails);
  bugDetails.current = currentBugDetails;
  type BugEvidence = {
    frame: GameFrameController | undefined;
    context: ReturnType<typeof bugContext>;
    log: string;
    error: ReturnType<typeof lastReportError>;
  };
  type BugOrigin = BugEvidence & { scope: string; branch: string; mayRepair: boolean };
  const bugOrigins = useRef(new WeakMap<object, BugOrigin>());
  const bugAttempt = useRef<
    | (BugEvidence & {
        key: string;
        target: Parameters<typeof fileBugRequest>[1];
        captures?: BugCapture[];
        replay?: BugReplay;
        moment: Promise<string | undefined>;
      })
    | undefined
  >(undefined);
  const fileBug = useCallback<FileBug>(
    async (text, log, attempt, captures, replay, play) => {
      const key = JSON.stringify([bugScope, attempt]);
      if (bugAttempt.current?.key !== key) {
        const current = bugContext();
        const origin = captures && [captures, ...captures].map((key) => bugOrigins.current.get(key)).find(Boolean);
        const sameScope = !origin || origin.scope === bugScope;
        const source = sameScope ? origin : undefined;
        const repairBranch = source ? jobBranchName(source.branch, branches.data) : jobBranch;
        const owner = sameScope && (source?.mayRepair ?? mayRepairBug) && repairBranch === 'main';
        const frame = source ? source.frame : sameScope ? frameRef.current : undefined;
        bugAttempt.current = {
          key,
          target: { gameId, branchId: repairBranch, owner },
          frame,
          context: source?.context ?? (current.gameId === gameId ? current : { gameId, buildHash: runningBuildId }),
          log: source?.log ?? log,
          error: source ? source.error : lastReportError(),
          captures: sameScope ? captures : undefined,
          replay: sameScope ? replay : undefined,
          // The report and job share the original moment even if a later step needs retrying.
          moment:
            signedIn && frame && frameRef.current === frame
              ? keepMoment(`Bug: ${text}`, play && { omitThumbnail: true, signal: play.signal }).catch(() => undefined)
              : Promise.resolve(undefined),
        };
      }
      const report = bugAttempt.current;
      const moment = await report.moment;
      const result = await fileBugRequest(
        {
          admit: admitJob,
          report: (input) =>
            sendReport(play ? { ...input, requireDelivery: true } : input, {
              context: report.context,
              error: report.error,
              skipScreenshot: Boolean(play) || !report.frame || frameRef.current !== report.frame,
            }),
        },
        { ...report.target, owner: report.target.owner && mayRepairBug },
        {
          text,
          log: report.log,
          attempt,
          captures: report.captures && captures,
          replay: report.replay,
          ...(moment ? { snapshotLink: moment } : {}),
          omitScreenshot: Boolean(play),
          signal: play?.signal,
        },
      );
      if (result.jobId) {
        void queryClient.invalidateQueries({ queryKey: gameJobsQueryKey(gameId) });
        void queryClient.invalidateQueries({ queryKey: myJobsQueryKey });
      }
      return result;
    },
    [branches.data, bugScope, gameId, jobBranch, keepMoment, mayRepairBug, queryClient, runningBuildId, signedIn],
  );
  const captureBugStills = useCallback(async (allowLegacyScreenshot = false): Promise<BugCapture[]> => {
    const frame = frameRef.current;
    const details = bugDetails.current;
    const context = bugContext();
    const origin = {
      scope: details.scope,
      branch: details.branch,
      mayRepair: details.mayRepair,
      frame,
      context:
        context.gameId === details.gameId ? context : { gameId: details.gameId, buildHash: details.runningBuildId },
      log: details.readBugLog(),
      error: lastReportError(),
    };
    const requests = [
      [0, 'Now'],
      [5_000, '−5 s'],
      [10_000, '−10 s'],
    ] as const;
    const images: Awaited<ReturnType<GameFrameController['captureStill']>>[] = frame
      ? await Promise.all(requests.map(async ([offsetMs]) => frame.captureStill(offsetMs))).catch(() => [])
      : [];
    if (allowLegacyScreenshot && !images[0] && frame) {
      const image = await frame.captureReport?.().catch(() => undefined);
      if (image) images[0] = { image };
    }
    const captures = requests.flatMap((request, index) =>
      images[index] ? [{ label: request[1], ...images[index]! }] : [],
    );
    // The sheet sends back this array (even with no stills) or the screenshots the player kept from it.
    for (const key of [captures, ...captures]) bugOrigins.current.set(key, origin);
    return captures;
  }, []);
  const capturePlayBugStills = useCallback(() => captureBugStills(true), [captureBugStills]);
  const captureLook = useCallback(async () => (await frameRef.current?.captureStill(0))?.image, []);
  const captureBugReplay = useCallback(
    async (): Promise<BugReplay | undefined> => frameRef.current?.captureReplay?.(),
    [],
  );
  const bugControls = useBugControls({
    file: fileBug,
    readLog: readBugLog,
    captureStills: capturePlayBugStills,
    captureReplay: captureBugReplay,
    gameTitle: game.data?.title,
    version: bugVersion,
    privateIssue: !filesBugAsOwner || game.data?.repoVisibility === 'private',
    errorCount: () => frameFaults.current.count + Number(Boolean(frameState.error)),
    dictationOwner: bugDictationOwner,
  });
  const askChange = useAskForChange({
    ...{ peer: room.snapshot?.role === 'peer', canEdit, ownsGame, mode, disabledReason: agentEditDisabledReason },
    ...{ requestMode, gameId, branchId: jobBranch, title: game.data?.title ?? '' },
  });
  const closeMenu = useCloseMenuAfterCheckpoint(persistNativeBeforeClose, suppressMenuStart, menuOpenRef, setMenuOpen);
  const identityScope = roomInviteIdentity(verified, launchScope, branch, roomBuildId, roomId, location, roomGrant);
  const { onRoomCreated, pendingRoom } = useRoomInviteActivation(mode, closeMenu, activateRoom, identityScope);
  const extraProps: GameExtraProps = useMemo(
    () => ({
      gameId,
      branchId: branch,
      buildId: roomBuildId,
      mode,
      canEdit,
      canViewVersions: verified && me.data?.platformRole === 'qa',
      authorityMode: frameState.manifest?.net?.authority,
      onNavigate: closeMenu,
      onRoomCreated,
      pendingRoom,
      identityScope,
      onRoomLeave: leaveRoom,
      roomSession: room.session,
      roomSnapshot: room.snapshot,
    }),
    [
      roomBuildId,
      branch,
      canEdit,
      verified,
      me.data?.platformRole,
      closeMenu,
      onRoomCreated,
      pendingRoom,
      identityScope,
      frameState.manifest?.net?.authority,
      gameId,
      leaveRoom,
      mode,
      room.session,
      room.snapshot,
    ],
  );
  const preferenceAction = useGamePreferenceActions({ gameId, game: game.data, mode, canEdit, queryClient });
  const snapshotAction = useSnapshotShareAction({
    available: signedIn && roomId === undefined && canCaptureSnapshot,
    disabled: frameState.bridgeState !== 'ready' || scenePreviewActive || arena.active,
    title: game.data?.title,
    keepMoment,
  });
  const askChangeActions = useMemo(
    () =>
      canCreate
        ? [
            {
              id: 'ask-change',
              label: 'Ask for a change',
              icon: 'speak',
              disabled: askChange.disabled,
              title: askChange.reason,
              onSelect: askChange.ask,
            },
          ]
        : [],
    [askChange.ask, askChange.disabled, askChange.reason, canCreate],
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
                      disabled:
                        room.snapshot?.role === 'peer' || openingScene || arena.pending > 0 || arena.recoveryRequired,
                      onSelect: playFromEditor,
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
              ...(signedIn && mode === 'play' && roomId === undefined
                ? [{ id: 'join-room', label: 'Join room', icon: 'link', onSelect: (): void => void navigate('/join') }]
                : []),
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
              ...askChangeActions,
            ],
            extras: gameExtraElements('topbar', extraProps),
            editorGameId: canEdit ? gameId : undefined,
            bug: bugControls,
            hideButton: hidesHostPause(mode, frameState),
          }
        : {
            actions: [
              {
                id: 'play',
                label: 'Play',
                icon: 'play',
                disabled: room.snapshot?.role === 'peer' || openingScene || arena.pending > 0 || arena.recoveryRequired,
                onSelect: playFromEditor,
              },
              { id: 'games', label: 'Games', icon: 'games', onSelect: (): void => void leaveRoom() },
              ...preferenceAction,
              ...snapshotAction,
              ...askChangeActions,
            ],
            extras: gameExtraElements('topbar', extraProps),
            editorGameId: canEdit ? gameId : undefined,
            bug: bugControls,
          },
    [
      askChangeActions,
      askChange.ask,
      arena.pending,
      arena.recoveryRequired,
      canCreate,
      canEdit,
      bugControls,
      extraProps,
      gameId,
      frameState.bridgeState,
      frameState.hostPauseVisible,
      frameState.back?.enabled,
      leaveRoom,
      mode,
      openingScene,
      playFromEditor,
      navigate,
      requestMode,
      roomId,
      room.snapshot?.role,
      preferenceAction,
      signedIn,
      snapshotAction,
    ],
  );
  useGameMenuControls(holdingList ? undefined : playMenuControls);

  const hudShown =
    mode === 'play' &&
    !needsImportedSaveRestore &&
    frameRef.current !== undefined &&
    frameState.manifest !== undefined &&
    frameSnapshot !== undefined;
  useCreatorPlayEvents({
    frame:
      hudShown && !requestIsolation && !isSlice && !snapshotId && mountedFrame?.recordsPlayEvents
        ? frameController
        : undefined,
    gameId,
    branchId: (linkedSnapshot ?? activeSnapshot)?.branchId,
    releaseId:
      build === 'published'
        ? getRunningReleaseId(gameId, runningBuildId, design.data?.release, publishedRelease)
        : undefined,
    build,
    principalScope: verified ? JSON.stringify([session?.user?.id, session?.session?.id]) : undefined,
  });
  /* The game confirmed the snapshot's payload: the review Play gate reads this from the app window. */
  const snapshotRestored =
    snapshotId !== undefined &&
    !snapshotRun.current.restarted &&
    snapshotLoaded?.id === snapshotId &&
    snapshotLoaded.generation === snapshotGeneration.current &&
    frameState.bridgeState === 'ready' &&
    !frameState.startupSaveError;
  useEffect(() => {
    if (snapshotRestored && snapshotLoaded?.generation === snapshotGeneration.current) {
      markSnapshotOpen(snapshotId, 'restored');
    } else if (window.__ogmSnapshot?.id === snapshotId && window.__ogmSnapshot?.state === 'restored') {
      delete window.__ogmSnapshot;
    }
  }, [snapshotId, snapshotLoaded, snapshotRestored]);
  const { onSaveSnapshot, onSavePersisted, resetAway } = useAwayPause({
    /* A slice and a snapshot run keep no away save: reopening either starts from its link again. */
    frame: mode === 'play' && !isolatedPlay && !snapshotId && !saveUnavailable ? frameController : undefined,
    gameId: awaySaveIsolated || saveUnavailable ? '' : gameId,
    playerId,
    buildId: isolatedPlay || snapshotId ? undefined : runningBuildId,
    solo: roomId === undefined,
    captureSaves: hudShown && !awaySaveIsolated && !saveUnavailable,
    scope: { userId: playerId, branch: saveBranch ?? branch },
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

  useEffect(() => setSavedScene(undefined), [gameId, mode, openScene]);
  useEffect(() => {
    if (sceneLoading && liveHead === null) pushToast('Could not read scene');
    if (!sceneLoading || !liveHead || !frameController?.loadScene || frameRef.current !== frameController) return;
    const opening = new AbortController();
    // Isolate the frame from player saves as soon as a load can change the live game.
    setSceneFrame({ frame: frameController, head: liveHead, status: 'loading' });
    void openInGame({ client: queryClient, frame: frameController, gameId, signal: opening.signal }, liveHead).then(
      () => {
        if (!opening.signal.aborted && frameRef.current === frameController) {
          setSceneFrame({ frame: frameController, head: liveHead, status: 'loaded' });
        }
      },
      () => {
        if (!opening.signal.aborted && frameRef.current === frameController) {
          setSceneFrame({ frame: frameController, head: liveHead, status: 'failed' });
          pushToast('Could not open scene in the game');
        }
      },
    );
    return () => opening.abort();
  }, [frameController, gameId, liveHead, queryClient, sceneLoading]);
  useEffect(() => {
    if (!playtestHead || frameRef.current !== frameController) return;
    const unsupported = frameState.bridgeState === 'ready' && !sceneLoading;
    const failed = selectedSceneStatus === 'failed' || (frameState.bridgeState === 'error' && !autoRetrying);
    if (unsupported) pushToast('Could not open scene in the game');
    if (unsupported || failed) exitScenePlaytest();
  }, [
    autoRetrying,
    exitScenePlaytest,
    frameController,
    frameState.bridgeState,
    playtestHead,
    sceneLoading,
    selectedSceneStatus,
  ]);
  useEffect(() => {
    // A scene test can play in the editor's frame. Leaving the selection restores a fresh game.
    if (sceneSelection === null && (resetSceneFrame.current || (sceneFrame && sceneFrame.frame === frameRef.current))) {
      resetSceneFrame.current = true;
      setScenePlaytest(undefined);
      setFrameAttempt((attempt) => attempt + 1);
    }
  }, [sceneSelection, sceneFrame]);
  /** The lighting panel edits the running game, so it hides while the map covers it. */
  const [mapOpen, setMapOpen] = useState(false);
  const playFailed =
    (accessFailed ||
      (frameState.bridgeState === 'error' && !autoRetrying) ||
      designLoadFailed ||
      linkedDesignUnavailable) &&
    !(mode === 'edit' && mapOpen);
  useEntryHold({
    holdingList,
    onEntryReady,
    accessFailed,
    accessPending,
    canEdit,
    roomPeer,
    shown:
      playFailed ||
      (mode === 'edit' &&
        (gameShown ||
          noEditor ||
          (bareNoBuild && !waitingForScenery && !scenerySource.isPending && frameState.bridgeState === 'ready'))),
  });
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
  const hasDesign = !!(activePreview ? previewDesign.data?.doc : shippedDesign.data?.doc);
  const panelEditor = !!frameState.manifest?.editorPanels?.length && hasDesign;
  const editorShell = mode === 'edit' && usesShell;
  const hasBuild = !noBuild || activePreview !== undefined || linkedSnapshot !== undefined;
  const gameLoads = !designLoadFailed && !linkedDesignUnavailable && hasBuild && frameState.bridgeState !== 'error';
  /* A game says which editor it has once it runs. Until then neither shows its tools, except over an open scene. */
  const v1Tools = mode === 'edit' && !editorShell && !!(frameState.manifest || !gameLoads || openScene);
  const sceneStrip = v1Tools || (editorShell && !sessionView);
  const mapPanel = editorShell || !!frameState.manifest?.editorPanels?.some((panel) => panel.id === 'map');
  const requestEdit = (instruction: string) =>
    submitEditRequest(
      editJobRequest({ gameId, branchId: jobBranch }, instruction, 'now', `edit:${crypto.randomUUID()}`),
    );
  const editorCanvas = (
    <>
      {mode === 'edit' && !previewPlaying && !sessionView?.readOnly && arena.selected && !arena.playing ? (
        <ArenaSurface arena={arena} />
      ) : null}
      {mode === 'edit' &&
      !previewPlaying &&
      !arena.selected &&
      frameRef.current !== undefined &&
      editorManifest !== undefined &&
      sessionStore !== undefined &&
      canvasOptions !== undefined ? (
        <GizmoOverlay
          activePrefab={placementDisabledReason ? undefined : canvasOptions.prefab}
          frame={frameRef.current}
          manifest={editorManifest}
          session={sessionStore}
          snap={canvasOptions.snap}
          onRequestPlacement={
            requestOnly && !placementDisabledReason && (noBuild || canvasOptions.prefab !== undefined)
              ? requestFallbackPlacement
              : undefined
          }
          onRequestDelete={
            requestDesignChange && !designRequestDisabledReason
              ? (entity) => requestEdit(`Remove ${describeRequestedEntity(entity)}.`)
              : undefined
          }
          onRequestTransform={
            requestDesignChange && !designRequestDisabledReason
              ? (entity, gizmo, target) =>
                  requestEdit(`Change ${describeRequestedEntity(entity)} using ${gizmo}: ${JSON.stringify(target)}.`)
              : undefined
          }
          allowReadOnlyRequests={noBuild && !agentEditDisabledReason}
        />
      ) : null}
    </>
  );
  const gameStage = (
    <div className="game-stage-area" data-edit-frame={mode === 'edit' ? '' : undefined}>
      {sceneStrip && !externalEmptyEditor && frameState.editorPanels?.map?.visible !== false && (
        <SceneStrip
          gameId={gameId}
          dimension={frameState.manifest?.dimension}
          canCreate={canEdit && roomId === undefined && sceneLoading && frameState.manifest?.dimension === '3d'}
          onReselect={
            sceneLoading && scenePreviewFailed
              ? () => {
                  setSavedScene(undefined);
                  setSceneReadAttempt((attempt) => attempt + 1);
                }
              : undefined
          }
          build={runningBuildId}
          scenarios={frameState.manifest?.scenarios}
          panelOpen={mapPanel ? panelMapOpen : undefined}
          hideToggle={!editorShell && mapPanel && hasDesign}
        />
      )}
      {v1Tools && !mapOpen && (
        <Hd2dPanel
          report={frameState.hd2d}
          apply={frameController?.applyHd2d}
          onSave={saveLighting}
          saveDisabledReason={agentEditDisabledReason}
        />
      )}
      <div className="game-stage" ref={setStageElement}>
        {v1Tools && <GlassPinnedNav className="editor-scroll-edge" aria-hidden="true" />}
        {v1Tools && !panelEditor && !snapshotsUnavailable && frameController?.seekReplay ? (
          <ReplayControls frame={frameController} open={replayViewerOpen} onOpenChange={setReplayViewerOpen} />
        ) : null}
        {frameState.bridgeState === 'ready' &&
        frameState.firstFrame &&
        frameState.back?.enabled &&
        !menuOpen &&
        room.snapshot?.matchPause === undefined ? (
          <GlassOrb
            className="studio-back-button studio-menu-button"
            data-game-play="true"
            data-play-view={mode === 'play' || undefined}
            overArtwork={mode === 'play'}
            aria-label={frameState.back.label ?? 'Back'}
            onClick={() => frameRef.current?.back?.()}
          >
            <Icon name="arrowLeft" />
          </GlassOrb>
        ) : null}
        <div className="game-frame" ref={containerRef} />
        {v1Tools && !mapOpen && !externalGame && !frameState.manifest?.palette?.items.length && (
          <AssetLibrary gameId={gameId} />
        )}
        {mode === 'edit' && !externalEmptyEditor && openScene && !(editorShell && (editorPlaying || arena.active)) ? (
          <MapEditor
            key={`${gameId}/${openScene}/${sceneReadAttempt}`}
            gameId={gameId}
            scene={openScene}
            onOpen={setMapOpen}
            onSceneHead={onSceneHead}
            onSaving={onSceneSaving}
          />
        ) : null}
        {mode === 'play' && frameController !== undefined ? (
          <DiagnosticsOverlay
            enabled={searchParams.get('net') === '1'}
            build={build}
            read={() => frameController.netInfo()}
            room={() => roomFacts(room.snapshot)}
            transport={() => ({ rttMs: room.snapshot?.rttMs })}
          />
        ) : null}
        {gameLoads ? (
          <LoadingLayer
            key={`${linkedSnapshot?.buildId ?? activePreview?.buildId ?? activeSnapshot?.buildId ?? 'pending'}-${frameAttempt}`}
            game={(hasPendingLogo ? loadingArt.data : null) ?? game.data ?? listedGame ?? { title: '' }}
            gameId={gameId}
            buildId={linkedSnapshot?.buildId ?? activePreview?.buildId ?? activeSnapshot?.buildId}
            metadataReady={!!(game.data ?? listedGame) || game.isError}
            opening={frameState.opening}
            load={frameState.load}
            firstFrame={firstFrame}
          />
        ) : null}
        {editorShell ? null : editorCanvas}
        {hudShown &&
        frameRef.current !== undefined &&
        frameState.manifest !== undefined &&
        frameSnapshot !== undefined ? (
          <PlatformHud
            key={JSON.stringify([gameId, session?.user?.id, saveBranch ?? branch, runningBuildId])}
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
            open={isGameRoute && (menuOpen || room.snapshot?.matchPause !== undefined)}
            paused={
              roomId === undefined
                ? menuOpen
                : room.snapshot?.matchPause !== undefined || (menuOpen && awayHold.current)
            }
            resumeDisabled={roomHeld || checkpointing}
            checkpointing={checkpointing}
            pauseName={room.snapshot?.matchPause?.name}
            resumeAt={room.snapshot?.matchPause?.resumeAt}
            serverOffsetMs={room.snapshot?.serverOffsetMs}
            saveContext={{
              branch: saveBranch ?? branch,
              buildId: runningBuildId ?? frameSnapshot.buildId,
              ...(frameReleaseId.current === undefined ? {} : { releaseId: frameReleaseId.current }),
              expectedUserId: playerId,
            }}
            saveApi={playerSaves?.forManifest(frameState.manifest)}
            saveRecovery={saveAccount ? { accountLabel: saveAccount, restart: recoveryRestart.restart } : undefined}
            hideDownload={isSlice || !!snapshotId || !!activePreview}
            saves={!awaySaveIsolated && !saveUnavailable && frameState.manifest.saves}
            saveWritesDisabled={frameState.startupSaveError || saveUnavailable}
            manualLoadDisabled={frameState.startupRecoveryUnavailable || saveUnavailable}
            setCloseLocked={setCloseLocked}
            onSaveSnapshot={onSaveSnapshot}
            onSavePersisted={onSavePersisted}
            manualSaveSlots={frameState.manifest.manualSaveSlots}
            manualAutoSave={frameState.manualAutoSave}
            saveSchema={frameState.manifest.saveSchema}
            migratesFrom={frameState.manifest.migratesFrom}
            onLeave={() => void leaveRoom()}
            onRestart={
              roomId === undefined && !scenePreviewActive
                ? () =>
                    void persistNativeBeforeClose().then(async (saved) => {
                      if (!saved || !(await finishNativeClose())) return;
                      suppressMenuStart.current = true;
                      setMenuOpen(false);
                      resetAway();
                      resetSaveScope();
                      if (isolatedSnapshot) snapshotRun.current.restarted = true;
                      else skipRestore.current = true;
                      setFrameAttempt((attempt) => attempt + 1);
                    })
                : undefined
            }
            onEdit={
              canEdit
                ? () =>
                    void requestMode('edit').then((changed) => {
                      if (!changed) return;
                      suppressMenuStart.current = true;
                      if (roomId !== undefined && awayHold.current) room.session?.send({ t: 'match.resume.request' });
                      setCloseLocked(false);
                      setMenuOpen(false);
                    })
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
            captureBugStills={capturePlayBugStills}
            captureBugReplay={captureBugReplay}
            bugLog={readBugLog}
            bugVersion={bugVersion}
            bugPrivateIssue={bugControls.privateIssue}
            bugErrorCount={bugControls.errorCount}
            bugDictationOwner={bugDictationOwner}
            onResume={() => {
              if (roomHeld || checkpointInProgress.current) return;
              setCloseLocked(false);
              if (roomId !== undefined && (room.snapshot?.matchPause || awayHold.current))
                room.session?.send({ t: 'match.resume.request' });
              setMenuOpen(false);
            }}
          />
        ) : null}
        <GameExtras placement="hud" {...extraProps} />
        {!pinnedSnapshot && activeSnapshot && updateGate.current.opened ? (
          <UpdateIndicator
            key={launchScope}
            initialResult={design.data?.release}
            currentBuildId={activeSnapshot.buildId}
            gameId={gameId}
            onPublishedRelease={setPublishedRelease}
            onError={reportUpdateFailure}
            onUpdate={() => window.location.reload()}
          />
        ) : null}
        <GameExtras placement="overlay" {...extraProps} />
        <RoomLayer
          directEntry={isDirectRoomEntry(roomId, location.state)}
          session={room.session}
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
        {mode === 'edit' && sideBranch && agentEditDisabledReason && (
          <div className="agent-edit-hint">
            <HintStrip hint={agentEditDisabledReason} />
          </div>
        )}
      </div>
    </div>
  );
  const editorBar: EditorBar = {
    disabled: arena.pending > 0 || openingScene || (!arena.recoveryRequired && room.snapshot?.role === 'peer'),
    onRetryArenaClose: arena.recoveryRequired ? () => arena.close(true) : undefined,
    onPlay: playFromEditor,
    playing: previewPlaying,
    onEdit: () => [arena.stop(editorShell), setEditorPlaying(false)],
    saved: savedLabel(editStartup ?? sessionView?.saved),
    /* Without a session there is no shell, and the plain bar's Back would cover the Scenes button. */
    onBack: (editorShell ? sessionView : panelEditor) ? () => void navigate('/all') : undefined,
    title: game.data?.title,
  };
  const editorChrome =
    mode === 'edit' &&
    !externalEmptyEditor &&
    editorManifest !== undefined &&
    sessionView !== undefined &&
    sessionStore !== undefined ? (
      <GameEditor
        shell={editorShell}
        bar={editorBar}
        canvas={editorCanvas}
        frame={frameRef.current}
        sessionStore={sessionStore}
        gameId={gameId}
        game={game.data}
        onAttachAssets={(items) => stageChatAssets(editorAssetDraftKey(gameId, jobBranch), items)}
        manifest={editorManifest}
        editorSearch={searchParams.toString()}
        onCatalogueNavigate={(path) => navigate(path)}
        suspendEditorPortals={!isGameRoute}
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
        agentEditDisabledReason={agentEditDisabledReason}
        designRequestDisabledReason={designRequestDisabledReason}
        placementDisabledReason={placementDisabledReason}
        defaults={activePreview ? previewDesign.data?.doc : shippedDesign.data?.doc}
        propertyDefaults={sessionView.ephemeral ? sessionView.previewBaseline : propertyBaseline.data?.doc}
        overrideKeys={applicableOverrideKeys(sessionView.ephemeral, baselineReady, propertyBaseline.data?.overrides)}
        baselineReady={baselineReady}
        baselineError={
          shippedDesign.isLoadingError || (!sessionView.ephemeral && !sessionView.readOnly && propertyBaseline.isError)
            ? 'Could not load editor defaults. Try reopening the editor.'
            : undefined
        }
        arena={arena}
        onPanelAction={(id) => {
          frameRef.current?.setMode('edit');
          frameRef.current?.editorAction?.(id);
          if (previewPlaying) frameRef.current?.setMode('play');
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
        onRequestLight={requestDesignChange && !designRequestDisabledReason ? requestLight : undefined}
        onCommand={(command) => {
          if (requestDesignChange) {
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
        onTool={(tool) => {
          arena.close();
          setEditorPlaying(false);
          sessionStore.getState().setTool(tool);
        }}
        onUndo={() => void sessionStore.getState().undo()}
        onRedo={() => void sessionStore.getState().redo()}
        onDelete={(entityId) => {
          const state = sessionStore.getState();
          if (requestDesignChange) {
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
          if (requestDesignChange) {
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
          if (requestDesignChange) {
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
          return changeInstanceCount(change, frameState.manifest!, frameRef.current!, sessionStore);
        }}
        onCanvasChange={setCanvasOptions}
      />
    ) : null;

  if (searchParams.get('mode') === 'edit' && accessPending) {
    return <section className="game-screen" aria-label="Play and edit" />;
  }

  return (
    <section
      className={`game-screen is-${mode === 'edit' ? 'editing' : 'playing'}${frameState.manifest?.capabilities.includes('scenery') ? ' is-scenery' : ''}${['not-saved', 'read-only', 'retrying'].includes(editStartup ?? sessionView?.saved ?? '') ? ' is-unsaved' : ''}`}
      aria-label="Play and edit"
    >
      <div
        data-game-underlay
        style={{ display: 'contents', visibility: isGameRoute ? 'visible' : 'hidden' }}
        inert={!isGameRoute}
      >
        {mode === 'edit' && !noEditor && !(editorShell && editorChrome) ? <EditPlayBar {...editorBar} /> : null}
        <GameEditWorkspace
          editing={mode === 'edit'}
          chatDisabledReason={askChange.reason}
          suspendEditorPortals={!isGameRoute}
          onPanelMap={() => setPanelMapOpen((value) => !value)}
          onPanelMapClose={() => setPanelMapOpen(false)}
          panelChat={!!editorChrome && panelEditor}
          shell={!!editorChrome && editorShell}
          barUntilSent={noEditor}
          game={
            noEditor ? <NoEditorStage game={game.data ?? listedGame ?? { title: '' }} gameId={gameId} /> : gameStage
          }
          conversation={{
            gameId,
            branchId: jobBranch,
            title: game.data?.title ?? '',
            ...conversation,
            reading: searchParams.get('composer') === 'stacked' ? 'stacked' : 'inline',
          }}
          editor={noEditor ? undefined : editorChrome}
        />
      </div>
      {/* The map maker edits the scene document, not the running build: a game that failed to load waits behind it. */}
      {playFailed &&
      (isGameRoute || isScopeRoute || accessFailed) &&
      !(isScopeRoute && verified && !me.isError && !account.isError) ? (
        <div className="screen-error" role="alert">
          {frameState.errorCode === 'runtime-unsupported' ? (
            <p>This game isn’t available to play here yet.</p>
          ) : frameState.errorCode === 'runtime-out-of-memory' ? (
            <p>This device doesn’t have enough memory to run this game.</p>
          ) : (
            <GlassButton
              tone="go"
              onClick={() => {
                if (game.isError) void game.refetch();
                if (me.isError) void me.refetch();
                if (account.isError) void account.refetch();
                if (designLoadFailed && design.isError) void design.refetch();
                if (activeSnapshot?.buildId === NO_BUILD_ID) void scenerySource.refetch();
                if (linkedDesignUnavailable) void linkedDesign.refetch();
                if (snapshotAccessUnavailable) void snapshotAccess.refetch();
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
            title: game.data?.title,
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
