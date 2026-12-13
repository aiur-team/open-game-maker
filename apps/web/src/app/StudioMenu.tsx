import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactElement,
} from 'react';
import { createPortal } from 'react-dom';
import { Link, matchPath, useLocation, useMatch, useNavigate } from 'react-router';

import {
  JOB_STAGE_WORDS,
  type CreatorCommand,
  type MemberJob,
  type QuestionSession as QueuedSession,
} from '@ogm/contracts/browser';

import { Icon } from '../components/Icon';
import {
  GlassActivityBanner,
  GlassButton,
  GlassMenuItem,
  GlassOrb,
  GlassProgress,
  GlassSheet,
  GlassSlider,
  GlassTag,
} from '../components/glass';
import { activateGlassOnEnter } from '../components/glass/activation';
import { MenuRing } from '../components/MenuCircle';
import { BugButton, BugSheet, useBugDraft } from '../features/bug-report';
import { editorAssetReturnUrl } from '../features/editor/asset-picker-navigation';
import { EnergyButton, EnergyDetail } from '../features/energy/EnergyButton';
import { ResourceChip } from '../features/energy/ResourceChip';
import { JobConversationModal } from '../features/build-chat/JobConversationModal';
import { resetChatAssetDrafts } from '../features/build-chat/asset-draft';
import { openConversation } from '../features/build-chat/conversation';
import { resetReviewDrafts } from '../features/commands-inbox/drafts';
import { isTerminal, setJobPaused, useMyJobs } from '../features/build-chat/jobs';
import { budgetPauseLabel } from '../features/build-chat/job-status';
import { DecisionDeck } from '../features/commands-inbox/DecisionDeck';
import {
  useCoreReviewCommands,
  useCreatorCommands,
  useCreatorReviewCommands,
} from '../features/commands-inbox/commands';
import { QuestionSession } from '../features/commands-inbox/QuestionSession';
import { ExecutorThread } from '../features/executor-thread/ExecutorThread';
import {
  closeThread,
  openThread,
  useNewestThreadText,
  useThreadAccess,
  useThreadPolling,
  useUnreadReplies,
} from '../features/executor-thread/thread';
import { signOut } from '../lib/api/auth';
import { readUpdates } from '../lib/notify/slice';
import { useSession } from '../lib/api/session';
import { getVolume, onChange, setMuted, setVolume, status } from '../lib/sound';
import { useAdminMe } from '../routes/admin/api';
import { requireAdmin } from '../routes/admin/guard';
import { useGames } from '../routes/games/useGames';
import type { GameSummary } from '../routes/games/types';
import {
  EDITOR_RESOURCES_MATCH,
  GAMES_RESOURCES_PATH,
  resourcesOrigin,
  useResourcesReturnFocus,
} from '../routes/settings/resources-location';
import { useGameMenu, type GameMenuAction } from './GameMenu';
import { VolumeCircle } from './VolumeCircle';
import { BuildPanel, combinedPercent, missingReviewTargets } from '../features/worker-builds/BuildTracker';
import { useWorkers } from '../features/worker-builds/useWorkers';
import { commandSource, readOnlyGameIds, withoutGameCommands } from '../features/worker-builds/review-command';
import { useWorkerReviews } from '../features/worker-builds/useWorkerReviews';
import { oneCardPerRound } from '../features/worker-builds/one-card-per-round';
import { useAdminReviewGames } from '../features/worker-builds/useAdminReviewGames';
import { useWorkerFinishes, type FinishedWorker } from '../features/worker-builds/useWorkerFinishes';
import { usePastTickets } from '../features/worker-builds/usePastTickets';
import { EditMenu } from '../features/game-menu/EditMenu';
import { BugComposer } from '../features/game-menu/BugComposer';
import { NeedsYou } from '../features/game-menu/NeedsYou';
import { reviewCards } from '../features/game-menu/model';

const RECENT_BUILD_MS = 5 * 60 * 1000;
const MAX_TRACKED_BUILDS = 100;
const activeBuildsByCreator = new Map<string, Set<string>>();

// The circle whose detail shows in the sheet under the row; one at a time.
type Sheet = 'volume' | 'bug' | 'builds' | 'energy';

export function StudioMenu() {
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const libraryClose = useRef<HTMLButtonElement>(null);
  const playerPanel = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);
  const openedOnPath = useRef<string | undefined>(undefined);
  const wasPaused = useRef(false);
  // On the games list the menu opens from its own button or from the sound control; focus goes back to the opener.
  const openedFromButton = useRef(false);
  const traySlot = useRef<HTMLDivElement>(null);
  // The tray keeps one container for the menu's whole life and only that container moves between the studio control
  // and the pause panel's More page, so stateful extras (a pending room invite) never remount on the way.
  const [trayHost] = useState(() => {
    const host = document.createElement('div');
    host.style.display = 'contents';
    return host;
  });
  const location = useLocation();
  useResourcesReturnFocus((target) => {
    if (target === 'menu') trigger.current?.focus({ preventScroll: true });
  });
  const isEditorResources = useMatch(EDITOR_RESOURCES_MATCH) !== null;
  const menu = useGameMenu();
  const previousGameMenuOpen = useRef(menu.open);
  const { setOpen: setGameMenuOpen, setGlobalOpen } = menu;
  const controls = isEditorResources ? undefined : menu.controls;
  const moreHost = isEditorResources ? null : menu.moreHost;
  const pausePanelVisible = !isEditorResources && menu.pausePanelVisible;
  const hostsPlayMenu = !isEditorResources && menu.hostsPlayMenu;
  const pathname = location.pathname.replace(/\/+$/, '') || '/';
  const [openPath, setOpenPath] = useState<string>();
  const open = openPath === pathname;
  const catalogueGame = matchPath('/g/:gameId/assets', pathname)?.params.gameId;
  const search = new URLSearchParams(location.search);
  const pickerReturn =
    catalogueGame && search.get('add') === '1'
      ? editorAssetReturnUrl(catalogueGame, search.get('returnTo'))
      : undefined;
  // Keep the inspector mounted on its current page while its picker visits the same game's catalogue.
  const suspendEditorMenu = openPath !== undefined && pickerReturn?.startsWith(`${openPath}?`) === true;
  const setOpen = useCallback((next: boolean) => setOpenPath(next ? pathname : undefined), [pathname]);
  useEffect(() => {
    if (!open && !suspendEditorMenu) setOpenPath(undefined);
  }, [open, suspendEditorMenu]);
  // Before paint, so the tray never shows a frame in the place it just left.
  useLayoutEffect(() => {
    const destination = moreHost ?? traySlot.current;
    if (destination && trayHost.parentNode !== destination) destination.appendChild(trayHost);
  });
  const { data: session } = useSession();
  const creatorId = session?.user.id;
  const admin = useAdminMe(Boolean(session));
  const fullMenu =
    !session ||
    (admin.attested !== false && (admin.data?.capability === 'creator' || requireAdmin(admin.data ?? null) === 'ok'));
  useEffect(() => {
    if (open && !fullMenu) playerPanel.current?.querySelector<HTMLElement>('button, a[href]')?.focus();
  }, [open, fullMenu]);
  const adminReviewGames = useAdminReviewGames(
    creatorId,
    admin.attested !== false && requireAdmin(admin.data ?? null) === 'ok',
  );
  const reviewViewKey = `${creatorId ?? 'signed-out'}:${adminReviewGames.data ? 'all' : 'own'}:${admin.data?.capability ?? 'unknown'}`;
  const reviewPrincipal = fullMenu && session ? creatorId : undefined;
  const gamesForCovers = useGames(reviewPrincipal ? 'creator' : undefined);
  const canCreate = reviewPrincipal !== undefined;
  const actionPrincipal = admin.data?.platformRole === 'qa' ? undefined : reviewPrincipal;
  const builds = useMyJobs(Boolean(actionPrincipal));
  const visibleJobs = useMemo(() => (actionPrincipal ? builds.jobs : []), [actionPrincipal, builds.jobs]);
  // Only the instance owner may read Commands; an API without the field keeps the old probe-and-hide behaviour.
  const commandPrincipal = admin.data && admin.data.commandOwner !== false ? actionPrincipal : undefined;
  const decisions = useCreatorCommands(commandPrincipal, session?.session?.id);
  const sound = useSyncExternalStore(onChange, status);
  const [volume, setLocalVolume] = useState(getVolume);
  const [announcement, setAnnouncement] = useState('');
  const [buildClock, setBuildClock] = useState(0);
  const [signingOut, setSigningOut] = useState(false);
  const [sheet, setSheet] = useState<Sheet>();
  const [acknowledged, setAcknowledged] = useState<{
    creatorId: string | undefined;
    finished: readonly FinishedWorker[];
  }>();
  const bugDraft = useBugDraft();
  // The deck belongs to the creator who opened it: another account signed in on this device never sees it.
  const [deck, setDeck] = useState<{ creatorId: string; command: CreatorCommand; gameScope?: string }>();
  const [questions, setQuestions] = useState<{ creatorId: string; session: QueuedSession }>();
  // `/all?menu=reviews[&review=<card>]` (#2275) opens the Tasks list, and that card, for the creator signed in.
  const [tasksLink, setTasksLink] = useState<{ creatorId: string; card?: string }>();
  const navigate = useNavigate();
  const game = isEditorResources ? null : matchPath('/g/:gameId/*', location.pathname);
  const isGameView = Boolean(game);
  const hasStudioHeader = Boolean(matchPath('/all', location.pathname) || matchPath('/new', location.pathname));
  // Kevin, 2026-12-01: "make menu accessible from game select": the games list shows the menu beside its header.
  const libraryMenu = Boolean(matchPath('/all', location.pathname) || matchPath('/games', location.pathname));
  // The catalogue's close button returns here.
  const catalogueState = { from: `${location.pathname}${location.search}` };
  const gameId = game?.params.gameId;
  useEffect(() => {
    setGlobalOpen(
      Boolean(isGameView && controls && new URLSearchParams(location.search).get('mode') !== 'edit' && open),
    );
    return () => setGlobalOpen(false);
  }, [isGameView, controls, location.search, open, setGlobalOpen]);
  const ownedGames = actionPrincipal ? builds.games.filter((item) => item.ownerId === creatorId) : [];
  // In a game, builds, reviews and Commands are that game's only; the core's and other games' stay on the library.
  const trackedGames = gameId === undefined ? ownedGames : ownedGames.filter((item) => item.id === gameId);
  const {
    workers: workerRows,
    feeds: workerFeeds,
    error: workerError,
    loading: workersLoading,
  } = useWorkers(trackedGames, undefined, reviewPrincipal);
  const workers = reviewPrincipal ? workerRows : [];
  const feeds = reviewPrincipal ? workerFeeds : [];
  const reviewGames =
    admin.data?.capability === 'player' && !adminReviewGames.data ? [] : (adminReviewGames.data?.games ?? trackedGames);
  const readOnlyReviewGames = readOnlyGameIds(adminReviewGames.data?.games ?? [], creatorId, admin.data?.capability);
  const reviewData = useWorkerReviews(
    gameId ? reviewGames.filter((item) => item.id === gameId) : reviewGames,
    reviewPrincipal,
  );
  const reviewError = reviewData.error || adminReviewGames.isError;
  const reviewsLoading = reviewData.loading || adminReviewGames.isLoading;
  const reviews = reviewData.reviews;
  const past = usePastTickets(trackedGames, reviewPrincipal);
  const gameReview = useCreatorReviewCommands(commandPrincipal, Boolean(adminReviewGames.data), session?.session?.id);
  const allCore = useCoreReviewCommands(commandPrincipal, session?.session?.id);
  const coreReview =
    gameId === undefined
      ? {
          ...allCore,
          commands:
            gameReview.loading || gameReview.error
              ? []
              : withoutGameCommands(allCore.commands, [
                  ...gameReview.commands,
                  ...(gameReview.decisionIds ?? []).map((decision_id) => ({ decision_id })),
                ]),
        }
      : { commands: [], targets: [], error: false, loading: false };
  const reviewScopeReady =
    !admin.isLoading && !adminReviewGames.isLoading && !(admin.data?.capability === 'player' && !adminReviewGames.data);
  const reviewCommandsAll = [
    ...gameReview.commands.filter(
      (command) => reviewScopeReady && (gameId === undefined || command.game_id === gameId),
    ),
    ...coreReview.commands,
  ];
  // A voice session represents its queued text questions as one entry; do not count those questions again.
  const sessionGames = new Set(decisions.sessions.map((session) => session.game_id));
  const reviewCommands = reviewCommandsAll.filter(
    (command) =>
      'source' in command ||
      command.text_only !== true ||
      command.decision_id.startsWith('report:') ||
      !sessionGames.has(command.game_id),
  );
  const carded = oneCardPerRound(reviews, reviewCommands);
  const { finished, dismiss: dismissFinished } = useWorkerFinishes(workers, feeds, reviewPrincipal);
  const visibleFinished = !reviewPrincipal
    ? []
    : gameId
      ? finished.filter(({ ticket }) => ticket.startsWith(gameId + ':'))
      : finished;
  const gameTitles = useMemo(
    () => new Map([...builds.games, ...(adminReviewGames.data?.games ?? [])].map(({ id, title }) => [id, title])),
    [builds.games, adminReviewGames.data],
  );
  const visibleBuilds = useMemo(() => recentBuilds(visibleJobs), [visibleJobs, buildClock]);
  // Status: every game the creator owns, live or not, with its running builds and what waits on them.
  const buildGroups = useMemo(
    () => statusGroups(groupBuilds(visibleBuilds, gameTitles), ownedGames),
    [gameTitles, ownedGames, visibleBuilds],
  );
  const scopedBuildGroups = gameId === undefined ? buildGroups : buildGroups.filter((group) => group.gameId === gameId);
  const buildingJobs = useMemo(() => visibleJobs.filter(isBuilding), [visibleJobs]);
  // Blocking still controls the menu state; its badge uses the approved orange for every open review.
  const blocked = canCreate && decisions.commands.some((command) => command.blocking);
  // The instance owner's thread with the Executor. A reply only raises a count, never text over the screen; its text
  // shows when the owner opens the thread.
  const threadAccess = useThreadAccess(actionPrincipal, session?.session?.id);
  useThreadPolling(actionPrincipal, threadAccess, session?.session?.id);
  const unreadReplies = useUnreadReplies(threadAccess ? reviewPrincipal : undefined);
  const newestThreadText = useNewestThreadText(threadAccess ? actionPrincipal : undefined);
  const menuTargets = [...missingReviewTargets(workers, reviews, reviewCommandsAll), ...coreReview.targets];
  const pendingReviews = reviewCards(carded.reviews, carded.commands, menuTargets).length;
  const menuDecisions = decisions.commands.filter(
    (command) =>
      (gameId === undefined || commandSource(command) === gameId) &&
      !reviewCommandsAll.some(
        (review) => commandSource(review) === commandSource(command) && review.decision_id === command.decision_id,
      ),
  );
  const menuSessions =
    gameId === undefined ? decisions.sessions : decisions.sessions.filter((session) => session.game_id === gameId);
  const menuBadge = pendingReviews + menuDecisions.length + menuSessions.length;
  // In a game's editor the menu is the paused modal (#1326): its badge counts only what is ready for review.
  const isEdit =
    gameId !== undefined &&
    new URLSearchParams(location.search).get('mode') === 'edit' &&
    admin.attested !== false &&
    admin.data?.capability === 'creator' &&
    (controls?.editorGameId === gameId || ownedGames.some((game) => game.id === gameId));
  useEffect(() => {
    if (isEdit && menu.open && !previousGameMenuOpen.current) setOpen(true);
    previousGameMenuOpen.current = menu.open;
  }, [isEdit, menu.open, setOpen]);
  useEffect(() => {
    if (isEdit) setGameMenuOpen(open);
  }, [isEdit, open, setGameMenuOpen]);
  useEffect(() => {
    if (isEdit) return () => setGameMenuOpen(false);
  }, [isEdit, setGameMenuOpen]);
  const editTargets = [...missingReviewTargets(workers, reviews, reviewCommandsAll), ...coreReview.targets];
  const editCards = reviewCards(carded.reviews, carded.commands, editTargets);
  const editSessions = gameId ? decisions.sessions.filter((item) => item.game_id === gameId) : decisions.sessions;
  const editDecisions = decisions.commands.filter(
    (command) =>
      (!gameId || commandSource(command) === gameId) &&
      !reviewCommandsAll.some((review) => review.decision_id === command.decision_id),
  );
  const editBadge = editCards.length + editDecisions.length + editSessions.length;
  // Play mode carries no tickets or agent context, so the button shows no count over a game.
  const badge = canCreate ? (isEdit ? editBadge : isGameView ? 0 : menuBadge) : 0;
  const menuProgress =
    canCreate && (!isGameView || isEdit)
      ? (combinedPercent(workers) ??
        (visibleBuilds.length
          ? Math.round(visibleBuilds.reduce((total, job) => total + buildPercent(job), 0) / visibleBuilds.length)
          : undefined))
      : undefined;
  const threadCommands = useMemo(
    // In a game, that game's Commands and the core's; on the library, all of them.
    () =>
      gameId === undefined
        ? decisions.commands
        : decisions.commands.filter((command) => 'source' in command || command.game_id === gameId),
    [decisions.commands, gameId],
  );

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      const target = event.target;
      if (
        !(target instanceof Node) ||
        root.current?.contains(target) ||
        (target instanceof Element &&
          target.closest(
            '[data-studio-menu-boundary], .ogm-glass-scrim, .job-conversation-backdrop, .review-deck-reason-backdrop, .review-deck-fullscreen-backdrop, .versioning-dialog-backdrop',
          ))
      ) {
        return;
      }
      setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (document.querySelector('[data-studio-menu-boundary="editor-asset-picker"]')) return;
      event.preventDefault();
      setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open, setOpen]);

  useEffect(() => {
    if (open && libraryMenu && fullMenu) libraryClose.current?.focus();
  }, [open, libraryMenu, fullMenu]);

  useEffect(() => {
    if (pausePanelVisible) {
      wasPaused.current = true;
      setOpen(false);
    } else if (wasPaused.current) {
      // An action can transfer focus into the game while closing the pause panel.
      if (!(document.activeElement instanceof HTMLIFrameElement)) trigger.current?.focus();
      wasPaused.current = false;
    }
  }, [pausePanelVisible, setOpen]);

  useEffect(() => {
    if (wasOpen.current && !open && !suspendEditorMenu) {
      setSheet(undefined);
      if (!pausePanelVisible) {
        const soundTrigger =
          hasStudioHeader && !openedFromButton.current
            ? root.current?.querySelector<HTMLButtonElement>('.studio-library-volume button')
            : null;
        // A navigation that closes the menu leaves focus to the page it opened (Resources focuses its own Back).
        if (openedOnPath.current === pathname && !(document.activeElement instanceof HTMLIFrameElement))
          (soundTrigger ?? trigger.current)?.focus();
        wasOpen.current = false;
        openedOnPath.current = undefined;
        openedFromButton.current = false;
      }
    }
    if (open) {
      wasOpen.current = true;
      openedOnPath.current ??= pathname;
    }
  }, [hasStudioHeader, open, pathname, sheet, pausePanelVisible, suspendEditorMenu]);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (!libraryMenu || params.get('menu') !== 'reviews' || !canCreate || !creatorId) return;
    const card = params.get('review');
    setTasksLink({ creatorId, ...(card ? { card } : {}) });
    setOpen(true);
    params.delete('menu');
    params.delete('review');
    const search = params.toString();
    void navigate({ search: search ? `?${search}` : '', hash: location.hash }, { replace: true });
  }, [canCreate, creatorId, libraryMenu, location.hash, location.search, navigate, setOpen]);

  const linkMenuOpen = useRef(false);
  useEffect(() => {
    if (open) linkMenuOpen.current = true;
    else if (linkMenuOpen.current) {
      linkMenuOpen.current = false;
      setTasksLink(undefined);
    }
  }, [open]);

  useEffect(() => {
    if (deck && deck.creatorId !== creatorId) setDeck(undefined);
  }, [creatorId, deck]);

  useEffect(() => {
    if (questions && questions.creatorId !== creatorId) setQuestions(undefined);
  }, [creatorId, questions]);

  useEffect(() => {
    if (!creatorId) return;
    const messages = buildAnnouncements(creatorId, visibleJobs, buildingJobs, gameTitles);
    if (messages.length > 0) setAnnouncement(messages.join('. '));
  }, [buildingJobs, visibleJobs, creatorId, gameTitles]);

  useEffect(() => {
    const nextExpiry = nextRecentBuildExpiry(visibleJobs);
    if (nextExpiry === undefined) return;
    const timer = window.setTimeout(
      () => setBuildClock((current) => current + 1),
      Math.max(0, nextExpiry - Date.now() + 1),
    );
    return () => window.clearTimeout(timer);
  }, [buildClock, visibleJobs]);

  const changeVolume = (next: number) => {
    setLocalVolume(next);
    setVolume(next);
  };
  const handleSignOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await signOut();
      resetChatAssetDrafts();
      resetReviewDrafts();
    } catch {
      setAnnouncement('Sign out failed. Try again.');
      setSigningOut(false);
    }
  };
  const close = () => setOpen(false);
  const gamePath = gameId === undefined ? undefined : `/g/${encodeURIComponent(gameId)}`;
  const toggleSheet = (next: Sheet) => setSheet((current) => (current === next ? undefined : next));
  // Nearest the menu button first; the row runs right to left.
  const circles: ReactElement[] = [];
  // Inside the pause panel's More page, actions the panel itself offers (Leave, Edit) and Sound are not repeated.
  const inPause = moreHost !== null;
  const trayOpen = (open && fullMenu) || inPause;
  if (controls) {
    circles.push(
      ...controls.actions
        .filter((action) => !inPause || !action.onPausePanel)
        .map((action) => <MenuAction key={action.id} action={action} close={close} />),
      ...controls.extras,
    );
  }
  if (canCreate && threadAccess) {
    circles.push(
      <GlassOrb
        key="ask"
        className="menu-circle"
        aria-label={unreadReplies > 0 ? `Ask: ${unreadReplies} new` : 'Ask'}
        onClick={() => {
          trigger.current?.focus();
          close();
          openThread();
        }}
      >
        <MenuRing />
        <Icon name="speak" />
        {unreadReplies > 0 ? (
          <span className="studio-menu-badge" aria-hidden="true">
            {unreadReplies}
          </span>
        ) : null}
      </GlassOrb>,
    );
  }
  if (session && canCreate) {
    circles.push(<EnergyButton key="energy" open={sheet === 'energy'} onToggle={() => toggleSheet('energy')} />);
  }
  const volumeCircle = (
    <VolumeCircle
      key="volume"
      sound={sound}
      volume={volume}
      onVolume={changeVolume}
      onMute={setMuted}
      sliderOpen={sheet === 'volume'}
      menuOpen={hasStudioHeader && open}
      blocked={hasStudioHeader && blocked}
      building={canCreate && hasStudioHeader && buildingJobs.length > 0}
      onMenu={
        hasStudioHeader
          ? () => {
              setOpen(true);
              setSheet(undefined);
            }
          : undefined
      }
      onSlider={() => {
        setOpen(true);
        setSheet('volume');
      }}
    />
  );
  if (canCreate && !isGameView)
    circles.push(<MenuLink key="activity" label="Activity" icon="hammer" to="/all/activity" close={close} />);
  if (!hasStudioHeader && !inPause) circles.push(volumeCircle);
  circles.push(<BugButton key="bug" open={sheet === 'bug'} onToggle={() => toggleSheet('bug')} />);
  if (gamePath && canCreate) {
    circles.push(
      <MenuLink key="versions" label="Versions" icon="versions" to={`${gamePath}/versions`} close={close} />,
      <MenuLink
        key="publish"
        label="Publish"
        icon="publish"
        to={`${gamePath}/releases?action=publish`}
        close={close}
      />,
      <MenuLink
        key="rollback"
        label="Rollback"
        icon="rollback"
        to={`${gamePath}/releases?action=rollback`}
        close={close}
      />,
    );
  }
  // Game extras can own in-flight operations (for example room creation), so only those controls stay mounted while
  // the tray is folded. The rest of the menu keeps its original open-only DOM lifetime.
  // The pause panel's More page carries only the game's own extras: play mode shows no tickets or agent context (#1326).
  const renderedCircles =
    inPause || !trayOpen
      ? fullMenu
        ? (controls?.extras ?? [])
        : []
      : libraryMenu
        ? circles
        : [
            ...(controls?.extras ?? []),
            ...(session
              ? [
                  <MenuLink
                    key="catalogue"
                    label="Catalogue"
                    icon="games"
                    to="/all/catalogue"
                    state={catalogueState}
                    close={close}
                  />,
                ]
              : []),
          ];
  if (session) {
    circles.push(<MenuLink key="settings" label="Settings" icon="settings" to="/settings" close={close} />);
    circles.push(
      <MenuLink
        key="catalogue"
        label="Catalogue"
        icon="games"
        to="/all/catalogue"
        state={catalogueState}
        close={close}
      />,
    );
    if (requireAdmin(admin.data ?? null) === 'ok') {
      circles.push(<MenuLink key="admin" label="Admin" icon="admin" to="/admin" close={close} />);
    }
    circles.push(
      <GlassOrb
        key="sign-out"
        className="menu-circle"
        aria-label="Sign out"
        disabled={signingOut}
        onClick={() => void handleSignOut()}
      >
        <MenuRing />
        <Icon name="signOut" />
      </GlassOrb>,
    );
  }

  let sheetContent: ReactElement | null = null;
  if (sheet === 'volume') {
    sheetContent = (
      <div id="studio-menu-volume" className="studio-menu-volume">
        <GlassSlider
          min={0}
          max={1}
          step="0.01"
          aria-label="Volume"
          value={volume}
          onChange={(event) => changeVolume(Number(event.target.value))}
        />
      </div>
    );
  } else if (sheet === 'bug') {
    // A report that finishes after another circle was tapped must not close that circle's sheet.
    sheetContent = controls?.bug ? (
      <BugComposer
        fileBug={controls.bug.file}
        log={controls.bug.readLog()}
        captureStills={controls.bug.captureStills}
        captureReplay={controls.bug.captureReplay}
        onBack={() => setSheet(undefined)}
      />
    ) : (
      <BugSheet draft={bugDraft} close={() => setSheet((current) => (current === 'bug' ? undefined : current))} />
    );
  } else if (sheet === 'energy' && session) {
    sheetContent = <EnergyDetail close={close} />;
  } else if (sheet === 'builds' && canCreate) {
    sheetContent = (
      <>
        <BuildPanel
          key={reviewPrincipal ? reviewViewKey : 'no-review'}
          creatorId={reviewPrincipal}
          gameId={gameId}
          workers={workers}
          past={past.tickets}
          historyError={past.error}
          historyLoading={past.loading}
          jobs={visibleJobs}
          finished={[
            ...new Map(
              [
                ...(reviewPrincipal && acknowledged && acknowledged.creatorId === reviewPrincipal
                  ? acknowledged.finished.filter((item) => !gameId || item.ticket.startsWith(`${gameId}:`))
                  : []),
                ...visibleFinished,
              ].map((item) => [item.ticket, item]),
            ).values(),
          ]}
          id="studio-menu-builds"
          onClose={() => setSheet(undefined)}
          activityHref={gameId ? `/all/activity?game=${encodeURIComponent(gameId)}` : '/all/activity'}
        />
        {scopedBuildGroups.length > 0 ? (
          <ul id="studio-menu-jobs" className="studio-menu-builds" aria-label="Build progress">
            {scopedBuildGroups.map((group) => (
              <li key={group.gameId}>
                <div className="studio-menu-build-group" role="group" aria-label={`${group.title} builds`}>
                  <div className="studio-menu-build-heading">
                    <strong>{group.title}</strong>
                    {group.live ? (
                      <Link to={`/g/${encodeURIComponent(group.gameId)}`} onClick={close}>
                        Live
                      </Link>
                    ) : null}
                    {group.playable ? (
                      <Link to={buildPath(group.playable)} onClick={close}>
                        Ready to try
                      </Link>
                    ) : null}
                  </div>
                  <ul>
                    {decisions.commands
                      .filter((command) => command.game_id === group.gameId)
                      .map((command) => (
                        <li key={command.decision_id} className="studio-menu-job-row">
                          <GlassMenuItem
                            className="studio-menu-job"
                            data-action-needed="true"
                            data-blocking={command.blocking}
                            onClick={() => {
                              trigger.current?.focus();
                              close();
                              if (creatorId) setDeck({ creatorId, command });
                            }}
                          >
                            <strong>{command.summary ?? command.title}</strong>
                            <span className="studio-menu-job-state">Waiting on you</span>
                          </GlassMenuItem>
                        </li>
                      ))}
                    {group.jobs.map((job) => {
                      const state = menuJobState(job);
                      const percent = buildPercent(job);
                      const paused = budgetPauseLabel(job);
                      return (
                        <li key={job.id} className="studio-menu-job-row">
                          <GlassMenuItem
                            className="studio-menu-job"
                            data-status={state}
                            data-success={job.state === 'done'}
                            data-action-needed={(job.openRequestCount ?? 0) > 0}
                            onClick={() => {
                              close();
                              openConversation(job.id);
                            }}
                          >
                            <strong>{job.plan.title}</strong>
                            <span className="studio-menu-job-state">{paused ?? menuJobStateLabel(state)}</span>
                            <span className="studio-menu-job-stage">{paused ? '' : buildStage(job)}</span>
                            <span className="studio-menu-job-percent">{percent}%</span>
                            <GlassProgress
                              className="studio-menu-job-progress"
                              aria-hidden="true"
                              label={`${job.plan.title} progress`}
                              value={percent}
                              tone={job.state === 'done' ? 'done' : 'work'}
                            />
                          </GlassMenuItem>
                          <PauseControl job={job} />
                        </li>
                      );
                    })}
                  </ul>
                </div>
              </li>
            ))}
          </ul>
        ) : null}
      </>
    );
  }

  const reviewEntry = (
    <NeedsYou
      key={reviewPrincipal ? `${reviewViewKey}:${gameId ?? 'all'}` : 'no-review'}
      creatorId={reviewPrincipal}
      initialOpen={Boolean(tasksLink && tasksLink.creatorId === reviewPrincipal)}
      initialCard={tasksLink && tasksLink.creatorId === reviewPrincipal ? tasksLink.card : undefined}
      onOpenChange={(next) => {
        if (!next) setTasksLink(undefined);
      }}
      onCardLinked={() => setTasksLink((link) => link && { creatorId: link.creatorId })}
      gameTitles={gameTitles}
      gameCovers={new Map((gamesForCovers.data ?? []).map((item) => [item.id, item.coverUrl]))}
      workers={workers}
      reviews={carded.reviews}
      commands={carded.commands}
      targets={menuTargets}
      decisions={menuDecisions}
      directCommands={decisions.commands}
      sessions={menuSessions}
      readOnlyReviewGames={readOnlyReviewGames}
      executor={
        canCreate && threadAccess && creatorId
          ? {
              ...(newestThreadText ? { last: newestThreadText } : {}),
              onOpen: openThread,
            }
          : undefined
      }
      error={reviewError || gameReview.error || coreReview.error}
      incomplete={
        builds.isLoading || workersLoading || reviewsLoading || gameReview.loading || coreReview.loading || workerError
      }
      onDecision={(command) => {
        if (!(window.innerWidth >= 900 && window.innerWidth > window.innerHeight)) {
          trigger.current?.focus();
          close();
        }
        if (creatorId) setDeck({ creatorId, command, ...(gameId ? { gameScope: gameId } : {}) });
      }}
      onQuestions={(session) => {
        if (!(window.innerWidth >= 900 && window.innerWidth > window.innerHeight)) {
          trigger.current?.focus();
          close();
        }
        if (creatorId) setQuestions({ creatorId, session });
      }}
    />
  );

  const tray = (
    <div
      className={`studio-menu-tray${!libraryMenu && !inPause ? ' is-global' : ''}`}
      data-gm-overlay-allowed
      hidden={!trayOpen}
    >
      <div className="studio-menu-row" role="group" aria-label="Menu" hidden={libraryMenu}>
        {renderedCircles.map((circle, index) => (
          <span key={circle.key} className="studio-menu-slot" style={{ '--i': index } as CSSProperties}>
            {circle}
            {!libraryMenu && !inPause && circle.key === 'catalogue' && (
              <span className="studio-menu-option-label">Catalogue</span>
            )}
          </span>
        ))}
      </div>
      {trayOpen && libraryMenu && fullMenu ? (
        <div
          id={libraryMenu ? 'studio-menu-panel' : undefined}
          className={libraryMenu ? 'studio-menu-sheet studio-library-sheet' : 'studio-menu-sheet'}
          role={libraryMenu ? 'dialog' : undefined}
          aria-label={libraryMenu ? 'Menu' : undefined}
          onKeyDown={libraryMenu ? activateGlassOnEnter : undefined}
        >
          {libraryMenu && (
            <header className="studio-library-sheet-head">
              {session && canCreate ? (
                <ResourceChip
                  onToggle={() => {
                    close();
                    void navigate(GAMES_RESOURCES_PATH, { state: resourcesOrigin(location, 'menu') });
                  }}
                />
              ) : null}
              <GlassOrb ref={libraryClose} size="sm" aria-label="Close menu" onClick={close}>
                <Icon name="close" />
              </GlassOrb>
            </header>
          )}
          {libraryMenu && !session && !sheetContent && (
            <GlassMenuItem className="ogm-studio-menu-item" onClick={() => toggleSheet('bug')}>
              <Icon name="bug" /> Report a problem
            </GlassMenuItem>
          )}
          {canCreate && !inPause ? (
            <>
              {reviewEntry}
              <div className={libraryMenu ? 'studio-library-places' : undefined}>
                <GlassMenuItem
                  className={libraryMenu ? 'ogm-studio-menu-item' : undefined}
                  onClick={() => {
                    readUpdates(gameId);
                    if (visibleFinished.length)
                      setAcknowledged((prior) => ({
                        creatorId,
                        finished: [
                          ...(prior && prior.creatorId === creatorId ? prior.finished : []),
                          ...visibleFinished,
                        ],
                      }));
                    dismissFinished(visibleFinished.map((item) => item.ticket));
                    toggleSheet('builds');
                  }}
                >
                  <Icon name={libraryMenu ? 'menuActivity' : 'activity'} className="ogm-menu-activity-icon" /> Activity
                  {libraryMenu && buildingJobs.length > 0 && (
                    <GlassTag className="ogm-menu-count" aria-hidden="true">
                      {buildingJobs.length}
                    </GlassTag>
                  )}
                </GlassMenuItem>
                {libraryMenu && session ? (
                  <>
                    <Link className={MENU_ITEM_LINK} to="/all/catalogue" state={catalogueState} onClick={close}>
                      <Icon name="games" /> Catalogue
                    </Link>
                    {threadAccess ? (
                      <GlassMenuItem
                        className="ogm-studio-menu-item"
                        onClick={() => {
                          close();
                          openThread();
                        }}
                      >
                        <Icon name="speak" /> Ask
                      </GlassMenuItem>
                    ) : null}
                    <GlassMenuItem className="ogm-studio-menu-item" onClick={() => toggleSheet('bug')}>
                      <Icon name="bug" /> Report a bug
                    </GlassMenuItem>
                    <Link className={MENU_ITEM_LINK} to="/settings" onClick={close}>
                      <Icon name="menuSettings" /> Settings
                    </Link>
                    {requireAdmin(admin.data ?? null) === 'ok' ? (
                      <Link className={MENU_ITEM_LINK} to="/admin" onClick={close}>
                        <Icon name="menuAdmin" /> Admin
                      </Link>
                    ) : null}
                    <GlassMenuItem
                      className="ogm-studio-menu-item ogm-menu-danger"
                      disabled={signingOut}
                      onClick={() => void handleSignOut()}
                    >
                      <Icon name="menuSignOut" /> Sign out
                    </GlassMenuItem>
                  </>
                ) : null}
              </div>
            </>
          ) : null}
          {sheetContent}
        </div>
      ) : null}
    </div>
  );

  return (
    <div ref={root} className="studio-menu-control">
      {hasStudioHeader && !libraryMenu && <div className="studio-library-volume">{volumeCircle}</div>}
      {hasStudioHeader && !libraryMenu && (
        <span id="studio-header-menu-hint" className="sr">
          Long press or Shift+F10 opens the menu
        </span>
      )}
      <GlassOrb
        ref={trigger}
        type="button"
        className="studio-menu-button"
        hidden={pausePanelVisible}
        aria-hidden={open || undefined}
        tabIndex={open ? -1 : undefined}
        data-game-play={Boolean(isGameView && controls)}
        data-library={libraryMenu || undefined}
        data-building={canCreate && buildingJobs.length > 0}
        data-blocking={blocked}
        aria-label="Menu"
        aria-describedby={badge > 0 || menuProgress !== undefined ? 'studio-menu-requests' : undefined}
        aria-expanded={open}
        aria-controls="studio-menu-panel"
        onClick={() => {
          // In play, every game opens the same play menu (ticket 2155).
          if (hostsPlayMenu) return setGameMenuOpen(true);
          openedFromButton.current = true;
          setOpen(!open);
          setSheet(undefined);
        }}
      >
        <MenuRing percent={menuProgress} />
        <Icon name="menu" />
        {badge > 0 && !open ? (
          <span className="studio-menu-badge" aria-hidden="true">
            {badge}
          </span>
        ) : null}
      </GlassOrb>
      {libraryMenu &&
        !open &&
        canCreate &&
        workers.some((worker) => worker.running) &&
        createPortal(
          <GlassActivityBanner
            className="studio-activity-banner"
            endIcon="›"
            onClick={() => {
              setOpen(true);
              setSheet('builds');
            }}
          >
            {workers.filter((worker) => worker.running).length}{' '}
            {workers.filter((worker) => worker.running).length === 1 ? 'agent' : 'agents'} working
          </GlassActivityBanner>,
          document.body,
        )}
      {badge > 0 || menuProgress !== undefined ? (
        <span id="studio-menu-requests" className="sr">
          {[
            badge > 0 ? `${badge} ${badge === 1 ? 'task' : 'tasks'} open` : '',
            menuProgress !== undefined ? `${menuProgress}% build progress` : '',
          ]
            .filter(Boolean)
            .join(', ')}
        </span>
      ) : null}
      <span className="sr" role="status" aria-live="polite">
        {announcement}
      </span>
      {!inPause && !fullMenu && open ? (
        <div ref={playerPanel} className="ogm-glass-scrim game-menu-shade" data-gm-overlay-allowed>
          <GlassSheet
            id="studio-menu-panel"
            className="game-menu"
            role="dialog"
            aria-modal="true"
            aria-label="Menu"
            onKeyDown={(event) => {
              if (event.key === 'Escape' && !event.defaultPrevented) {
                event.preventDefault();
                close();
              }
              if (event.key !== 'Tab') return;
              const items = [
                ...event.currentTarget.querySelectorAll<HTMLElement>(
                  'button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled])',
                ),
              ];
              const first = items[0];
              const last = items.at(-1);
              if (event.shiftKey && document.activeElement === first) {
                event.preventDefault();
                last?.focus();
              } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault();
                first?.focus();
              }
            }}
          >
            <div className="game-menu-head">
              <h2>Menu</h2>
            </div>
            {sheet === 'bug' ? (
              sheetContent
            ) : (
              <div className="game-menu-body is-play">
                <GlassButton tone="go" size="lg" block onClick={close}>
                  Resume
                </GlassButton>
                {controls?.actions.find((action) => action.id === 'games') ? (
                  <GlassButton
                    size="lg"
                    block
                    aria-label="Leave game"
                    onClick={() => {
                      close();
                      controls.actions.find((action) => action.id === 'games')?.onSelect();
                    }}
                  >
                    <Icon name="signOut" />
                  </GlassButton>
                ) : (
                  <Link className={BIG_BUTTON_LINK} to="/all" aria-label="Leave game" onClick={close}>
                    <Icon name="signOut" />
                  </Link>
                )}
                <GlassButton size="lg" block onClick={() => setSheet('bug')}>
                  Report a bug
                </GlassButton>
              </div>
            )}
          </GlassSheet>
        </div>
      ) : null}
      {(libraryMenu || !fullMenu || inPause) && <div ref={traySlot} style={{ display: 'contents' }} />}
      {!inPause && fullMenu && !libraryMenu ? (
        <EditMenu
          key={reviewPrincipal ? reviewViewKey : 'no-review'}
          open={open || suspendEditorMenu}
          suspended={suspendEditorMenu}
          onClose={close}
          reviewsEntry={open && canCreate ? reviewEntry : undefined}
          cards={editCards}
          sessions={editSessions}
          decisions={editDecisions}
          inbox={{
            workers,
            reviews: carded.reviews,
            commands: carded.commands,
            readOnlyReviewGames,
            targets: editTargets,
            error: reviewError || gameReview.error || coreReview.error,
            incomplete:
              builds.isLoading ||
              workersLoading ||
              reviewsLoading ||
              gameReview.loading ||
              coreReview.loading ||
              workerError,
          }}
          creatorId={reviewPrincipal}
          gamePath={gamePath}
          resourceGameId={
            gameId && controls?.editorGameId === gameId && new URLSearchParams(location.search).get('mode') === 'edit'
              ? gameId
              : undefined
          }
          title={(gameId && gameTitles.get(gameId)) || 'Menu'}
          onBug={() => toggleSheet('bug')}
          onActivity={
            canCreate
              ? () => {
                  readUpdates(gameId);
                  if (visibleFinished.length)
                    setAcknowledged((prior) => ({
                      creatorId,
                      finished: [...(prior && prior.creatorId === creatorId ? prior.finished : []), ...visibleFinished],
                    }));
                  dismissFinished(visibleFinished.map((item) => item.ticket));
                  setSheet('builds');
                }
              : undefined
          }
          sheet={
            sheet === 'volume' ? (
              <>
                <GlassOrb size="sm" aria-label="Back" onClick={() => setSheet(undefined)}>
                  <Icon name="caretLeft" />
                </GlassOrb>
                {sheetContent}
              </>
            ) : (
              sheetContent
            )
          }
          game={listedGame(gamesForCovers.data, gameId)}
          sound={{ volume, muted: sound === 'off', onVolume: changeVolume, onMute: setMuted }}
          utility={<div ref={traySlot} style={{ display: 'contents' }} />}
          canCreate={
            canCreate && (!gameId || controls?.editorGameId === gameId || ownedGames.some((item) => item.id === gameId))
          }
          admin={requireAdmin(admin.data ?? null) === 'ok'}
          signedIn={Boolean(session)}
          signingOut={signingOut}
          actions={controls?.actions ?? []}
          onQuestions={(item) => {
            close();
            if (creatorId) setQuestions({ creatorId, session: item });
          }}
          onDecision={(command) => {
            close();
            if (creatorId) setDeck({ creatorId, command });
          }}
          onAsk={
            threadAccess
              ? () => {
                  close();
                  openThread();
                }
              : undefined
          }
          onSignOut={() => void handleSignOut()}
        />
      ) : null}
      {createPortal(tray, trayHost)}
      {canCreate && reviewPrincipal ? <JobConversationModal /> : null}
      {canCreate && threadAccess && creatorId ? (
        <ExecutorThread
          creatorId={creatorId}
          title={(gameId && gameTitles.get(gameId)) || 'Executor'}
          context={{
            ...(gameId ? { game_id: gameId } : {}),
            screen: location.pathname.slice(0, 300),
          }}
          commands={threadCommands}
          onOpenCommand={(command) => {
            closeThread();
            setDeck({ creatorId, command });
          }}
        />
      ) : null}
      {deck && deck.creatorId === reviewPrincipal ? (
        <DecisionDeck
          commands={
            deck.gameScope
              ? decisions.commands.filter((command) => commandSource(command) === deck.gameScope)
              : decisions.commands
          }
          first={deck.command}
          onClose={() => setDeck(undefined)}
        />
      ) : null}
      {questions && questions.creatorId === reviewPrincipal ? (
        <QuestionSession
          session={questions.session}
          creatorId={questions.creatorId}
          onClose={() => setQuestions(undefined)}
        />
      ) : null}
    </div>
  );
}

function listedGame(games: readonly GameSummary[] | undefined, id: string | undefined) {
  const game = games?.find((item) => item.id === id);
  return game && { ...game, version: game.stats?.version };
}

/* Links that look like library controls: a router Link cannot be the component, so it carries the component's classes. */
const MENU_CIRCLE_LINK = 'ogm-glass-orb ogm-tone-glass ogm-size-md menu-circle';
const MENU_ITEM_LINK = 'ogm-glass-row ogm-glass-menu-item ogm-studio-menu-item';
const BIG_BUTTON_LINK = 'ogm-glass-button ogm-tone-glass ogm-size-lg ogm-block';

function MenuLink({
  label,
  icon,
  to,
  state,
  close,
}: {
  label: string;
  icon: string;
  to: string;
  state?: unknown;
  close(): void;
}) {
  return (
    <Link className={MENU_CIRCLE_LINK} aria-label={label} to={to} state={state} onClick={close}>
      <MenuRing />
      <Icon name={icon} />
    </Link>
  );
}

function MenuAction({ action, close }: { action: GameMenuAction; close(): void }) {
  return (
    <GlassOrb
      className="menu-circle"
      aria-label={action.label}
      disabled={action.disabled}
      onClick={() => {
        close();
        action.onSelect();
      }}
    >
      <MenuRing />
      <Icon name={action.icon} />
    </GlassOrb>
  );
}

function recentBuilds(jobs: readonly MemberJob[], now = Date.now()): MemberJob[] {
  return jobs.filter((job) => {
    if (!isTerminal(job.state)) return true;
    const finishedAt = Date.parse(job.terminalAt ?? job.updatedAt);
    return Number.isFinite(finishedAt) && now - finishedAt <= RECENT_BUILD_MS;
  });
}

type BuildGroup = { gameId: string; title: string; jobs: MemberJob[]; playable?: MemberJob; live?: boolean };
type MenuJobState = 'not-started' | 'active' | 'paused' | 'parked' | 'finished';

function groupBuilds(jobs: readonly MemberJob[], names: ReadonlyMap<string, string | undefined>): BuildGroup[] {
  const groups = new Map<string, BuildGroup>();
  for (const job of jobs) {
    const group = groups.get(job.gameId) ?? {
      gameId: job.gameId,
      title: buildName(job, names),
      jobs: [],
    };
    group.jobs.push(job);
    if (job.state === 'done' && job.kind !== 'scope' && group.playable === undefined) group.playable = job;
    groups.set(job.gameId, group);
  }
  return [...groups.values()];
}

// The build groups, then each owned game with nothing building, so the sheet answers "is everything live?" per game.
function statusGroups(
  groups: BuildGroup[],
  owned: readonly { id: string; title?: string; live?: boolean }[],
): BuildGroup[] {
  const live = new Map(owned.map((game) => [game.id, game.live === true]));
  const shown = new Set(groups.map((group) => group.gameId));
  return [
    ...groups.map((group) => ({ ...group, live: live.get(group.gameId) ?? false })),
    ...owned
      .filter((game) => !shown.has(game.id))
      .map((game) => ({ gameId: game.id, title: game.title ?? game.id, jobs: [], live: game.live === true })),
  ];
}

function buildPath(job: MemberJob): string {
  return `/g/${encodeURIComponent(job.gameId)}?v=${encodeURIComponent(job.branchId)}`;
}

function menuJobState(job: MemberJob): MenuJobState {
  if (isTerminal(job.state)) return 'finished';
  if (job.state === 'paused_budget') return 'paused';
  if (job.stage === 'parked') return 'parked';
  if (job.stage === 'paused' || job.stage === 'out_of_budget') return 'paused';
  if (
    job.state === 'queued' ||
    job.state === 'admitted' ||
    job.state === 'filed' ||
    job.stage === 'queued_ogm' ||
    job.stage === 'waiting_capacity' ||
    job.stage === 'waiting_provider'
  ) {
    return 'not-started';
  }
  return 'active';
}

// A build aiur can pause: its ticket is filed and its agent is not held by the budget. Resume undoes only a pause made here.
function pauseAction(job: MemberJob): 'pause' | 'resume' | null {
  if (!job.aiurRepo || typeof job.aiurIssueNumber !== 'number') return null;
  if (!['filed', 'running'].includes(job.state)) return null;
  if (job.pausedReason === 'admin') return 'resume';
  if (job.pausedReason !== null || job.stage === 'parked') return null;
  return 'pause';
}

function PauseControl({ job }: { job: MemberJob }): ReactElement | null {
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const action = pauseAction(job);
  if (action === null) return null;
  return (
    <>
      <GlassOrb
        size="sm"
        className="studio-menu-job-control"
        aria-label={`${action === 'pause' ? 'Pause' : 'Resume'} ${job.plan.title}`}
        disabled={pending}
        onClick={() => {
          setPending(true);
          setFailed(false);
          setJobPaused(job.id, action === 'pause')
            .catch(() => setFailed(true))
            .finally(() => setPending(false));
        }}
      >
        <Icon name={action === 'pause' ? 'pause' : 'play'} />
      </GlassOrb>
      {failed ? (
        <span className="studio-menu-job-error" role="alert">
          {action === 'pause' ? "Couldn't pause" : "Couldn't resume"}
        </span>
      ) : null}
    </>
  );
}

function isBuilding(job: MemberJob): boolean {
  if (isTerminal(job.state) || job.state === 'paused_budget') return false;
  if (job.stage) return job.stage === 'building' || job.stage === 'final_tests' || job.stage === 'fixing';
  return job.state === 'running';
}

function menuJobStateLabel(state: MenuJobState): string {
  return {
    'not-started': 'Not started',
    active: 'Active',
    paused: 'Paused',
    parked: 'Parked',
    finished: 'Finished',
  }[state];
}

function nextRecentBuildExpiry(jobs: readonly MemberJob[], now = Date.now()): number | undefined {
  const expiries = jobs.flatMap((job) => {
    if (!isTerminal(job.state)) return [];
    const finishedAt = Date.parse(job.terminalAt ?? job.updatedAt);
    const expiry = finishedAt + RECENT_BUILD_MS;
    return Number.isFinite(expiry) && expiry > now ? [expiry] : [];
  });
  return expiries.length > 0 ? Math.min(...expiries) : undefined;
}

function buildAnnouncements(
  creatorId: string,
  jobs: readonly MemberJob[],
  active: readonly MemberJob[],
  names: ReadonlyMap<string, string | undefined>,
): string[] {
  const known = activeBuildsByCreator.get(creatorId) ?? new Set<string>();
  const messages: string[] = [];
  for (const job of active) {
    if (known.has(job.id)) continue;
    known.add(job.id);
    messages.push(`Building ${buildName(job, names)}`);
  }
  for (const job of jobs) {
    if (isTerminal(job.state) && known.delete(job.id)) {
      messages.push(`Finished building ${buildName(job, names)}`);
    }
  }
  while (known.size > MAX_TRACKED_BUILDS) known.delete(known.values().next().value!);
  if (known.size > 0) activeBuildsByCreator.set(creatorId, known);
  else activeBuildsByCreator.delete(creatorId);
  return messages;
}

function buildName(job: MemberJob, names: ReadonlyMap<string, string | undefined>): string {
  return names.get(job.gameId) ?? job.plan.title;
}

function buildStage(job: MemberJob): string {
  if (job.stageText) return job.stageText;
  if (job.stage) return JOB_STAGE_WORDS[job.stage];
  return job.state === 'done' ? 'Ready to try' : 'Building';
}

function buildPercent(job: MemberJob): number {
  return job.state === 'done' ? 100 : (job.progressPercent ?? 0);
}
