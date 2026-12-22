import { refreshScrollParallax, refreshScrollParallaxDuring } from '../../components/glass/scroll-parallax';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router';

import { registerTestApi } from '../../app/testHook';
import { GlassButton, GlassOrb } from '../../components/glass';
import { useAdminMe } from '../admin/api';
import { requireAdmin } from '../admin/guard';
import { useSession } from '../../lib/api/session';
import { ApiError } from '../../lib/api/client';
import { set as setMusic } from '../../lib/sound';
import { GameCell } from './GameCell';
import {
  cancelGlides,
  fitExitingLayers,
  glideCover,
  glideTiles,
  measureCovers,
  measureTiles,
  type CoverRect,
  type TileRects,
} from './flip';
import { GameDetail } from './GameDetail';
import { startTrailer, stopOtherTrailers, stopTrailers } from './trailerVideo';
import { useModerationDirectory } from './useModerationDirectory';
import { Tile } from './Tile';
import { TransitionGrid } from './TransitionGrid';
import { isGameSetupIncomplete, type GameSummary, type JobView } from './types';
import { indexActiveJobs, useActiveJobs } from './useActiveJobs';
import { useBranches } from './useBranches';
import { useGames } from './useGames';
import { denyGames, gamesDenied } from './gamesCache';
import { measureGridColumns, useGridNav } from './useGridNav';
import { useGridCapacity } from './useGridCapacity';
import { rememberEditTransition } from './edit-transition';
import './games.css';
import './games-responsive.css';
import './games-list.css';

// Cards a phone or a desktop row shows before scrolling: their art loads first.
const FIRST_SCREEN = 4;
const NO_GAMES: GameSummary[] = [];
let gamesApiRegistered = false;
const gamesTestSnapshot: { selected: string | null; tiles: string[] } = { selected: null, tiles: [] };

type SpotlightState = {
  autoSpotlight?: unknown;
  spotlightDismissed?: unknown;
  scrollToSpotlight?: unknown;
  restoreCog?: unknown;
};

export function GamesScreen({
  editLoading = false,
  editSnapshot,
  onCancelEdit,
}: {
  editLoading?: boolean;
  editSnapshot?: { games: GameSummary[]; jobs: JobView[] };
  onCancelEdit?: () => void;
} = {}) {
  const landscape = useSyncExternalStore(subscribeLandscape, landscapeSnapshot, () => false);
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const spotlightState = location.state as SpotlightState | null;
  const spotlightDismissed = spotlightState?.spotlightDismissed === true;
  const { data: session } = useSession();
  const me = useAdminMe(Boolean(session));
  const userId = session?.user?.id;
  const sessionId = session?.session?.id ?? null;
  const [creatorRevocation, setCreatorRevocation] = useState<{ userId: string; sessionId: string | null } | null>(null);
  const creatorRevoked = creatorRevocation?.userId === userId && creatorRevocation?.sessionId === sessionId;
  useEffect(() => {
    const onAccessState = (event: Event) => {
      const detail = (event as CustomEvent<{ userId: string; capability: string }>).detail;
      if (userId && detail?.userId === userId && detail.capability === 'player') {
        denyGames(userId, 'creator');
        setCreatorRevocation({ userId, sessionId });
      }
    };
    window.addEventListener('ogm:access-state', onAccessState);
    return () => window.removeEventListener('ogm:access-state', onAccessState);
  }, [userId, sessionId]);
  useEffect(() => {
    if (me.attested && me.data?.user?.id === userId && me.data?.capability === 'creator') setCreatorRevocation(null);
  }, [me.attested, me.data?.user?.id, me.data?.capability, userId]);
  const priorRole = useRef<{ userId: string; sessionId: string | null; role: 'creator' | 'player' } | null>(null);
  const denied = me.error instanceof ApiError && [401, 403].includes(me.error.status);
  useLayoutEffect(() => {
    if (denied) {
      denyGames(userId, 'creator');
      denyGames(userId, 'player');
    }
  }, [denied, userId]);
  if (userId && me.attested && me.data?.user?.id === userId && me.data.capability) {
    priorRole.current = { userId, sessionId, role: me.data.capability };
  } else if (
    (!me.isError && !me.isFetching) ||
    denied ||
    !userId ||
    priorRole.current?.userId !== userId ||
    priorRole.current?.sessionId !== sessionId ||
    (me.data != null && (me.data.user.id !== userId || me.data.capability !== priorRole.current?.role))
  ) {
    priorRole.current = null;
  }
  const requestedRole = editLoading
    ? me.attested && !denied && !creatorRevoked && me.data?.capability === 'creator'
      ? 'creator'
      : undefined
    : me.attested !== false && me.data?.user?.id === session?.user?.id
      ? me.data?.capability
      : priorRole.current?.role;
  const role = creatorRevoked && requestedRole === 'creator' ? undefined : requestedRole;
  const gamesQuery = useGames(role);
  const libraryDenied =
    gamesDenied(userId, role) || (gamesQuery.error instanceof ApiError && [401, 403].includes(gamesQuery.error.status));
  // Keep only the catalogue already displayed in this mounted, attested session.
  // A cached catalogue from an earlier session must still be revalidated first.
  const displayedPlayerGames = useRef<{ userId: string; sessionId: string | null; games: GameSummary[] } | null>(null);
  if (
    role !== 'player' ||
    !userId ||
    displayedPlayerGames.current?.userId !== userId ||
    displayedPlayerGames.current?.sessionId !== sessionId ||
    (gamesQuery.error instanceof ApiError && [401, 403].includes(gamesQuery.error.status))
  ) {
    displayedPlayerGames.current = null;
  }
  if (role === 'player' && userId && gamesQuery.isSuccess && !gamesQuery.isFetching) {
    displayedPlayerGames.current = { userId, sessionId, games: gamesQuery.data };
  }
  const canCreate =
    editLoading ||
    (Boolean(session?.user?.id) &&
      me.attested !== false &&
      me.data?.user?.id === session?.user?.id &&
      me.data?.capability === 'creator');
  const attestedAccount = me.attested && me.data?.user?.id === userId && !libraryDenied ? me.data : undefined;
  const canManage =
    !creatorRevoked && attestedAccount?.capability === 'creator' && attestedAccount.platformRole !== 'qa';
  const canUsePlayerTools = Boolean(attestedAccount && (!creatorRevoked || attestedAccount.capability === 'player'));
  const moderation =
    !creatorRevoked && userId && requireAdmin(attestedAccount ?? null) === 'ok' ? { userId, sessionId } : undefined;
  const jobsQuery = useActiveJobs();
  const editorDowngraded = editLoading && (creatorRevoked || (me.attested && me.data?.capability !== 'creator'));
  const realGames =
    libraryDenied || denied || editorDowngraded
      ? NO_GAMES
      : (editSnapshot?.games ??
        (role === 'player' && (gamesQuery.isFetching || gamesQuery.isError)
          ? gamesQuery.error instanceof ApiError && [401, 403].includes(gamesQuery.error.status)
            ? NO_GAMES
            : (displayedPlayerGames.current?.games ?? NO_GAMES)
          : (gamesQuery.data ?? NO_GAMES)));
  const selectedId = searchParams.get('spotlight');
  const {
    library: games,
    publishedVersion,
    directoryFailed,
    retryDirectory,
  } = useModerationDirectory(
    realGames,
    moderation,
    selectedId,
    gamesQuery.isRefetchError ? gamesQuery.dataUpdatedAt : undefined,
  );
  const jobs = editSnapshot?.jobs ?? (canCreate ? (jobsQuery.data ?? []) : []);
  const selected = games.find((game) => game.id === selectedId) ?? null;
  const autoSpotlight = selectedId === spotlightState?.autoSpotlight;
  const activeTrailer = autoSpotlight ? undefined : selected?.trailerUrl;
  const setupBlocked = selected && isGameSetupIncomplete(selected);
  const branchesQuery = useBranches(selected?.delistedAt || setupBlocked ? null : (selected?.id ?? null));
  const branches = branchesQuery.data ?? [];
  const showRetry = gamesQuery.isError || branchesQuery.isError;
  const gridRef = useRef<HTMLDivElement>(null);
  const pendingRects = useRef<TileRects | null>(null);
  const pendingFocusId = useRef<string | null>(null);
  const pendingCovers = useRef<Map<string, CoverRect> | null>(null);
  const scrollSettling = useRef<{ id: string; key: string; finish(align?: boolean): void } | null>(null);
  const previousRects = useRef<TileRects>(new Map());
  const previousCovers = useRef(new Map<string, CoverRect>());
  const lastLayout = useRef<{ games: GameSummary[]; selectedId: string | null } | null>(null);
  const activeJobs = useMemo(() => indexActiveJobs(jobs), [jobs]);
  const sortedGames = useMemo(() => sortGames(games, activeJobs), [games, activeJobs]);
  const selectedIndex = selected ? sortedGames.findIndex((game) => game.id === selected.id) : null;
  const gridCapacity = useGridCapacity(
    gridRef,
    sortedGames.length > 0 && (!gamesQuery.isPending || Boolean(editSnapshot)),
    refreshScrollParallax,
  );
  const initialViewChosen = useRef(false);
  const fitsThumbnailRow = gridCapacity !== null && sortedGames.length <= gridCapacity;
  useEffect(() => {
    setMusic('menu');
    return () => setMusic('off');
  }, []);
  useEffect(() => () => stopTrailers(), []);
  useEffect(() => () => scrollSettling.current?.finish(), []);
  useEffect(() => stopOtherTrailers(activeTrailer), [activeTrailer]);
  useLayoutEffect(() => {
    if (!selectedId) return;
    return () => {
      scrollSettling.current?.finish();
      scrollSettling.current = null;
      window.scrollTo({ top: window.scrollY, behavior: 'instant' });
    };
  }, [selectedId]);
  const branch = branches.find((item) => item.name === 'main') ?? branches[0];
  const captureTransition = () => {
    pendingRects.current = measureTiles(gridRef.current);
    pendingCovers.current = measureCovers(gridRef.current);
  };
  const select = (index: number) => {
    if (editLoading) return;
    const game = sortedGames[index];
    if (!game) return;
    startTrailer(game);
    initialViewChosen.current = true;
    captureTransition();
    const next = new URLSearchParams(searchParams);
    next.set('spotlight', game.id);
    // Commit selection before another key can close it using the previous location.
    setSearchParams(next, { state: { scrollToSpotlight: game.id }, flushSync: true });
  };
  const close = () => {
    if (editLoading) {
      onCancelEdit?.();
      return;
    }
    stopTrailers();
    scrollSettling.current?.finish();
    scrollSettling.current = null;
    window.scrollTo({ top: window.scrollY, behavior: 'instant' });
    initialViewChosen.current = true;
    const returningTo = selected?.id;
    captureTransition();
    const next = new URLSearchParams(searchParams);
    next.delete('spotlight');
    setSearchParams(next, { state: { spotlightDismissed: true } });
    pendingFocusId.current = returningTo ?? null;
  };

  const open = (index: number, mode: 'play' | 'edit' = 'play') => {
    if (editLoading) return;
    const game = sortedGames[index];
    if (
      !game ||
      game.id !== selected?.id ||
      game.delistedAt ||
      setupBlocked ||
      game.canPlay === false ||
      (mode === 'edit' && game.canEdit === false)
    )
      return;
    // The ordinary Play entry follows the release. Edit opens the selected working branch.
    const version = mode === 'edit' && branch?.latestBuildId ? `v=${encodeURIComponent(branch.id)}&` : '';
    const transition =
      mode === 'edit' && session?.user.id
        ? rememberEditTransition({
            userId: session.user.id,
            sessionId: session.session?.id ?? null,
            games: realGames,
            jobs,
          })
        : undefined;
    navigate(`/g/${encodeURIComponent(game.id)}?${version}mode=${mode}`, {
      state:
        mode === 'edit'
          ? { editOrigin: { pathname: location.pathname, search: location.search, transition } }
          : undefined,
    });
  };

  const nav = useGridNav({
    count: sortedGames.length,
    selectedIndex,
    columns: () => measureGridColumns(gridRef.current),
    onSelect: select,
    onOpen: open,
    onClose: close,
    containerRef: gridRef,
  });

  useEffect(() => {
    if (initialViewChosen.current || gamesQuery.isPending || gamesQuery.isFetching || jobsQuery.isPending) return;
    const first = sortedGames.find((game) => !game.delistedAt);
    if (gridCapacity === null) return;

    initialViewChosen.current = true;
    if (!first || selectedId || spotlightDismissed || !fitsThumbnailRow) return;
    const next = new URLSearchParams(searchParams);
    next.set('spotlight', first.id);
    // Keep the initial spotlight open for browsing without starting playback.
    setSearchParams(next, { replace: true, state: { autoSpotlight: first.id } });
  }, [
    fitsThumbnailRow,
    gamesQuery.isPending,
    gamesQuery.isFetching,
    gridCapacity,
    jobsQuery.isPending,
    searchParams,
    selectedId,
    setSearchParams,
    sortedGames,
    spotlightDismissed,
  ]);

  useEffect(() => {
    if (!pendingFocusId.current || selectedId || !gridRef.current) return;
    const cell = [...gridRef.current.querySelectorAll<HTMLElement>('[data-game-id]')].find(
      (item) => item.dataset.gameId === pendingFocusId.current,
    );
    cell?.querySelector<HTMLButtonElement>('.game-tile')?.focus({ preventScroll: true });
    pendingFocusId.current = null;
  }, [selectedId, gamesQuery.isPending]);

  useLayoutEffect(() => {
    const grid = gridRef.current;
    if (!grid) return;
    const previousSelection = lastLayout.current?.selectedId;
    if (lastLayout.current?.games !== sortedGames || previousSelection !== selectedId) {
      lastLayout.current = { games: sortedGames, selectedId };
      cancelGlides();
      fitExitingLayers(grid);
      if (previousSelection !== selectedId) {
        scrollSettling.current?.finish();
        scrollSettling.current = null;
      }
      if (selectedId && previousSelection !== selectedId && spotlightState?.scrollToSpotlight === selectedId) {
        const cell = [...grid.querySelectorAll<HTMLElement>('[data-game-id]')].find(
          (item) => item.dataset.gameId === selectedId,
        );
        if (cell) {
          scrollToGame(cell);
          scrollSettling.current = { id: selectedId, key: location.key, finish: settleGameScroll(cell) };
        }
      }
      const nextRects = measureTiles(grid);
      const before = pendingRects.current ?? previousRects.current;
      for (const id of new Set([selectedId, previousSelection])) {
        if (!id) continue;
        const cover = pendingCovers.current?.get(id) ?? previousCovers.current.get(id) ?? null;
        glideCover(grid, before, cover);
      }
      glideTiles(grid, before);
      const animations = [...grid.querySelectorAll('[data-game-id]')].flatMap((cell) => cell.getAnimations?.() ?? []);
      refreshScrollParallaxDuring(animations);
      pendingCovers.current = null;
      pendingRects.current = null;
      previousRects.current = nextRects;
    }
    return () => {
      previousRects.current = measureTiles(grid);
      previousCovers.current = measureCovers(grid);
    };
  }, [sortedGames, selectedId, gamesQuery.isPending, location.state]);

  // A retry line above the grid can shift every card without resizing the grid.
  useLayoutEffect(refreshScrollParallax, [showRetry]);

  useLayoutEffect(() => {
    gamesTestSnapshot.selected = selected?.id ?? null;
    gamesTestSnapshot.tiles = sortedGames.map((game) => game.id);
  }, [selected?.id, sortedGames]);
  useEffect(() => {
    if (gamesApiRegistered || !window.__ogmHost) return;
    gamesApiRegistered = true;
    registerTestApi('games', {
      selected: () => gamesTestSnapshot.selected,
      tiles: () => [...gamesTestSnapshot.tiles],
    });
  }, []);

  if (gamesQuery.isPending && me.isError && (!editSnapshot || denied))
    return (
      <div className="games-screen glass-controls">
        <RetryLine onRetry={() => void me.refetch()} />
      </div>
    );

  if (gamesQuery.isPending && !editSnapshot)
    return (
      <div className="games-loading" role="progressbar" aria-label="Loading">
        <span />
      </div>
    );

  return (
    <div
      className={`games-screen glass-controls${fitsThumbnailRow ? ' games-single-row' : ''}${selected ? ' is-open' : ''}`}
    >
      {directoryFailed && (
        <RetryLine message="Couldn’t refresh delisted games." onRetry={() => void retryDirectory()} />
      )}
      {gamesQuery.isError && games.length === 0 ? (
        <RetryLine onRetry={() => void gamesQuery.refetch()} />
      ) : (
        <>
          {showRetry && (
            <RetryLine
              onRetry={() => void Promise.all([gamesQuery.refetch(), jobsQuery.refetch(), branchesQuery.refetch()])}
            />
          )}
          {sortedGames.length === 0 ? (
            <p className="games-empty">
              {role === 'player' ? 'No games available yet.' : 'No games yet. Start with a new idea.'}
            </p>
          ) : (
            <div className="games-floor">
              <TransitionGrid
                gridRef={gridRef}
                order={sortedGames}
                selectedId={selectedId}
                onSnapshot={captureTransition}
                onKeyDown={(event) => {
                  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) {
                    initialViewChosen.current = true;
                  }
                  nav.onKeyDown(event);
                }}
              >
                {sortedGames.map((game, index) => (
                  <GameCell
                    key={game.id}
                    game={game}
                    selected={game.id === selected?.id}
                    playTrailer={!autoSpotlight}
                    openId={selected?.id}
                    eager={index < FIRST_SCREEN}
                    tile={
                      <Tile
                        game={game}
                        sharedCover={!(landscape && game.id === selected?.id)}
                        eager={index < FIRST_SCREEN}
                        canModerate={Boolean(moderation) && !game.id.startsWith('showcase:')}
                        owned={game.ownerId === userId}
                        selected={false}
                        tabIndex={nav.tabIndexFor(index)}
                        onFocus={() => nav.focusAt(index)}
                        onClick={() => {
                          nav.focusAt(index);
                          select(index);
                        }}
                      />
                    }
                    spotlight={
                      game.id === selected?.id && selected ? (
                        <GameDetail
                          game={selected}
                          initialContentKey={location.key}
                          onInitialContentSettled={() => {
                            if (scrollSettling.current?.id === game.id && scrollSettling.current.key === location.key) {
                              scrollSettling.current.finish(true);
                              scrollSettling.current = null;
                            }
                          }}
                          sharedCover
                          onPlay={setupBlocked ? undefined : () => open(selectedIndex ?? -1, 'play')}
                          onEdit={
                            canCreate && selected.canEdit && !setupBlocked
                              ? () => open(selectedIndex ?? -1, 'edit')
                              : undefined
                          }
                          editLoading={editLoading}
                          canManage={canManage && (selected.ownerId === userId || Boolean(moderation))}
                          initialCogOpen={spotlightState?.restoreCog === selected.id}
                          canViewForks={canUsePlayerTools}
                          allowDownload={canUsePlayerTools}
                          moderation={moderation}
                          publishedVersion={publishedVersion}
                          onClose={close}
                        />
                      ) : null
                    }
                  />
                ))}
              </TransitionGrid>
            </div>
          )}
        </>
      )}

      {!selected && canCreate && !editLoading && !libraryDenied && !denied && (
        <GlassOrb tone="create" size="fab" className="games-new" aria-label="New game" onClick={() => navigate('/new')}>
          <span className="plus" aria-hidden="true">
            <svg viewBox="0 0 16 16" width="14" height="14">
              <path d="M8 2.5v11M2.5 8h11" stroke="currentColor" strokeWidth="3" strokeLinecap="round" fill="none" />
            </svg>
          </span>
        </GlassOrb>
      )}
    </div>
  );
}

function settleGameScroll(cell: HTMLElement): (align?: boolean) => void {
  if (typeof ResizeObserver === 'undefined') return () => {};
  let height = cell.offsetHeight;
  let active = true;
  const observer = new ResizeObserver(() => {
    if (cell.offsetHeight === height) return;
    height = cell.offsetHeight;
    scrollToGame(cell);
  });
  const finish = (align = false) => {
    if (!active) return;
    active = false;
    observer.disconnect();
    for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) window.removeEventListener(type, stop, true);
    if (align && cell.offsetHeight !== height) scrollToGame(cell);
  };
  const stop = () => finish();
  for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) window.addEventListener(type, stop, true);
  observer.observe(cell);
  return finish;
}

function scrollToGame(cell: HTMLElement) {
  const rect = cell.getBoundingClientRect();
  // The cell's scroll margin keeps it below the top controls' strip.
  const margin = Number.parseFloat(getComputedStyle(cell).scrollMarginTop) || 0;
  const top = window.scrollY + rect.top - margin;
  const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
  const bottom = window.scrollY + rect.bottom - window.innerHeight;
  window.scrollTo({
    top: Math.max(0, Math.min(maxScroll, cell.nextElementSibling && top <= maxScroll ? top : bottom)),
    behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
  });
}

// Landscape swaps the list for a cover rail beside the opened game, where the opened tile keeps its own cover.
const landscapeQuery = '(orientation: landscape)';
function subscribeLandscape(callback: () => void) {
  if (typeof window.matchMedia !== 'function') return () => {};
  const media = window.matchMedia(landscapeQuery);
  media.addEventListener?.('change', callback);
  return () => media.removeEventListener?.('change', callback);
}
function landscapeSnapshot() {
  return typeof window.matchMedia === 'function' && window.matchMedia(landscapeQuery).matches;
}

function sortGames(games: GameSummary[], jobs: ReadonlyMap<string, JobView>): GameSummary[] {
  const comingSoon = (game: GameSummary) => Number(game.releaseState === 'coming_soon');
  return [...games].sort((left, right) => {
    // Ticket 3743: Coming soon games follow every game that is out, also when the player opened one before.
    if (comingSoon(left) !== comingSoon(right)) return comingSoon(left) - comingSoon(right);
    // Ticket 2267: the player's played games lead, last played first; games they never played follow, newest first.
    if (Boolean(left.lastPlayedAt) !== Boolean(right.lastPlayedAt)) return left.lastPlayedAt ? -1 : 1;
    const recency = (right.lastPlayedAt || right.createdAt).localeCompare(left.lastPlayedAt || left.createdAt);
    if (recency) return recency;
    const building = Number(jobs.has(right.id)) - Number(jobs.has(left.id));
    return building || right.createdAt.localeCompare(left.createdAt) || left.title.localeCompare(right.title);
  });
}

function RetryLine({ message = 'Couldn’t refresh the library.', onRetry }: { message?: string; onRetry(): void }) {
  return (
    <p className="games-retry" role="alert">
      {message}{' '}
      <GlassButton size="sm" onClick={onRetry}>
        Try again
      </GlassButton>
    </p>
  );
}
