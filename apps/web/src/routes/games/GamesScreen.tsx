import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';

import { registerTestApi } from '../../app/testHook';
import { GlassButton, GlassOrb } from '../../components/glass';
import { useAdminMe } from '../admin/api';
import { useSession } from '../../lib/api/session';
import { useDock } from '../../features/build-chat/dock';
import { getGame } from '../../features/editor/api';
import { GameExportDialog } from '../../features/export/GameExportDialog';
import { releaseKeys } from '../game/releases/api';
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
import { GameDetail, gameAccent } from './GameDetail';
import { startTrailer, stopOtherTrailers, stopTrailers } from './trailerVideo';
import { mergeShowcase } from './showcase';
import { Tile } from './Tile';
import { TransitionGrid } from './TransitionGrid';
import { type GameSummary, type JobView } from './types';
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
  const spotlightDismissed = isSpotlightDismissed(location.state);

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
  const canManage = Boolean(
    me.attested &&
    userId &&
    me.data?.user?.id === userId &&
    me.data.capability === 'creator' &&
    !libraryDenied &&
    !creatorRevoked,
  );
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
  const games = useMemo(() => mergeShowcase(realGames), [realGames]);
  const jobs = editSnapshot?.jobs ?? (canCreate ? (jobsQuery.data ?? []) : []);
  const selectedId = searchParams.get('spotlight');
  const selected = games.find((game) => game.id === selectedId) ?? null;
  const goblin = realGames.find(
    (item) => item.slug === 'goblin-cellar' || (!item.slug && item.title === 'Goblin Cellar'),
  );
  const target = selected?.id.startsWith('showcase:')
    ? selected.showcase?.id === 'goblin-cellar'
      ? goblin
      : null
    : selected;
  const exportTargetId = target?.id ?? '';
  const canLoadExport = Boolean(userId && role && exportTargetId && target?.canPlay !== false && !editLoading);
  const { data: gameDetails } = useQuery({
    queryKey: [...releaseKeys.published(exportTargetId), 'handheld-export', userId, sessionId],
    enabled: canLoadExport,
    staleTime: 0,
    queryFn: ({ signal }) =>
      getGame(exportTargetId, signal).catch((error: unknown) => {
        // Store a confirmed denial so a later temporary failure cannot revive stale eligibility.
        if (error instanceof ApiError && [401, 403, 404].includes(error.status)) return null;
        throw error;
      }),
    retry: false,
  });
  const handheldExport =
    canLoadExport && gameDetails?.exportBuildId
      ? {
          gameId: gameDetails.id,
          buildId: gameDetails.exportBuildId,
          isOwner: gameDetails.ownerId === userId,
          requires3d: gameDetails.exportGame?.requires3d ?? false,
          deckRequirements: gameDetails.exportGame?.deckRequirements,
          isGbaRom: gameDetails.exportGame?.isGbaRom ?? false,
        }
      : undefined;
  const exportSelectionKey = JSON.stringify([location.key, userId, sessionId, selectedId]);
  const exportDialogKey =
    handheldExport && JSON.stringify([exportSelectionKey, handheldExport.gameId, handheldExport.buildId]);
  const [exportInvoker, setExportInvoker] = useState<{
    key: string;
    selectionKey: string;
    button: HTMLButtonElement;
  }>();
  const gridRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!exportInvoker || exportInvoker.key === exportDialogKey) return;
    setExportInvoker(undefined);
    if (exportInvoker.selectionKey !== exportSelectionKey || document.activeElement !== document.body) return;
    const focusTarget = exportInvoker.button.isConnected
      ? exportInvoker.button
      : gridRef.current?.querySelector<HTMLButtonElement>('.games-spotlight .games-close');
    focusTarget?.focus({ preventScroll: true });
  }, [exportDialogKey, exportInvoker, exportSelectionKey]);
  const branchesQuery = useBranches(target?.id ?? null);
  const branches = branchesQuery.data ?? [];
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
  const gridCapacity = useGridCapacity(gridRef, sortedGames.length > 0);
  const initialViewChosen = useRef(false);
  const fitsThumbnailRow = gridCapacity !== null && sortedGames.length <= gridCapacity;

  useEffect(() => {
    setMusic('menu');
    return () => setMusic('off');
  }, []);
  useEffect(() => () => stopTrailers(), []);
  useEffect(() => () => scrollSettling.current?.finish(), []);
  useEffect(() => stopOtherTrailers(selected?.trailerUrl), [selected?.trailerUrl]);
  useLayoutEffect(() => {
    if (!selectedId) return;
    return () => {
      scrollSettling.current?.finish();
      scrollSettling.current = null;
      window.scrollTo({ top: window.scrollY, behavior: 'instant' });
    };
  }, [selectedId]);

  const branch = branches.find((item) => item.name === 'main') ?? branches[0];
  const canOpen = Boolean(
    (selected?.id.startsWith('showcase:') && selected.showcase?.id !== 'goblin-cellar') || (selected && target),
  );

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
      !canOpen ||
      game.canPlay === false ||
      (mode === 'edit' && game.canEdit === false)
    )
      return;
    if (game.id.startsWith('showcase:') && game.showcase && game.showcase.id !== 'goblin-cellar') {
      navigate(`/g/showcase/${encodeURIComponent(game.showcase.id)}?mode=${mode}`);
      return;
    }
    if (!target) return;
    // Opens at once; the game screen resolves main itself and shows the loading screen until the build is ready.
    const version = branch?.latestBuildId ? `v=${encodeURIComponent(branch.id)}&` : '';
    const transition =
      mode === 'edit' && session?.user.id
        ? rememberEditTransition({
            userId: session.user.id,
            sessionId: session.session?.id ?? null,
            games: realGames,
            jobs,
          })
        : undefined;
    navigate(`/g/${encodeURIComponent(target.id)}?${version}mode=${mode}`, {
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
    if (sortedGames.length === 0) return;
    if (gridCapacity === null) return;

    initialViewChosen.current = true;
    if (selectedId || spotlightDismissed || !fitsThumbnailRow) return;
    const next = new URLSearchParams(searchParams);
    next.set('spotlight', sortedGames[0]!.id);
    setSearchParams(next, { replace: true });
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
      if (
        selectedId &&
        previousSelection !== selectedId &&
        typeof location.state === 'object' &&
        location.state !== null &&
        (location.state as { scrollToSpotlight?: unknown }).scrollToSpotlight === selectedId
      ) {
        const cell = [...grid.querySelectorAll<HTMLElement>('[data-game-id]')].find(
          (item) => item.dataset.gameId === selectedId,
        );
        if (cell) {
          scrollToGame(cell);
          if (!selectedId.startsWith('showcase:'))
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
      pendingCovers.current = null;
      pendingRects.current = null;
      previousRects.current = nextRects;
    }
    return () => {
      previousRects.current = measureTiles(grid);
      previousCovers.current = measureCovers(grid);
    };
  }, [sortedGames, selectedId, gamesQuery.isPending, location.state]);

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
      {gamesQuery.isError && games.length === 0 ? (
        <RetryLine onRetry={() => void gamesQuery.refetch()} />
      ) : (
        <>
          {(gamesQuery.isError || branchesQuery.isError) && (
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
                    openId={selected?.id}
                    eager={index < FIRST_SCREEN}
                    accent={game.id === selected?.id ? gameAccent(game) : undefined}
                    tile={
                      <>
                        <Tile
                          game={game}
                          sharedCover={!(landscape && game.id === selected?.id)}
                          eager={index < FIRST_SCREEN}
                          selected={false}
                          tabIndex={nav.tabIndexFor(index)}
                          onFocus={() => nav.focusAt(index)}
                          onClick={() => {
                            nav.focusAt(index);
                            select(index);
                          }}
                        />
                      </>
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
                          onPlay={() => open(selectedIndex ?? -1, 'play')}
                          onEdit={canCreate && selected.canEdit ? () => open(selectedIndex ?? -1, 'edit') : undefined}
                          onDownload={
                            exportDialogKey
                              ? (button) =>
                                  setExportInvoker({ key: exportDialogKey, selectionKey: exportSelectionKey, button })
                              : undefined
                          }
                          editLoading={editLoading}
                          canManage={canManage}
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
      {selected && handheldExport && exportInvoker && exportInvoker.key === exportDialogKey && (
        <GameExportDialog
          key={exportDialogKey}
          {...handheldExport}
          onClose={() => {
            setExportInvoker(undefined);
            exportInvoker.button.focus({ preventScroll: true });
          }}
          onAskAgent={
            canCreate && selected.canEdit && branch
              ? () =>
                  useDock.getState().startEdit({
                    gameId: handheldExport.gameId,
                    branchId: branch.id,
                    title: selected.title,
                  })
              : undefined
          }
        />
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

// The dismissal rides on the history entry so the few-games select view stays dismissed.
function isSpotlightDismissed(state: unknown): boolean {
  return (
    typeof state === 'object' &&
    state !== null &&
    (state as { spotlightDismissed?: unknown }).spotlightDismissed === true
  );
}

function sortGames(games: GameSummary[], jobs: ReadonlyMap<string, JobView>): GameSummary[] {
  return [...games].sort((left, right) => {
    const leftPlaceholder = left.id.startsWith('showcase:');
    const rightPlaceholder = right.id.startsWith('showcase:');
    if (leftPlaceholder && rightPlaceholder) return 0;
    if (leftPlaceholder) return 1;
    if (rightPlaceholder) return -1;
    // Ticket 2267: the player's played games lead, last played first; games they never played follow, newest first.
    if (Boolean(left.lastPlayedAt) !== Boolean(right.lastPlayedAt)) return left.lastPlayedAt ? -1 : 1;
    const recency = (right.lastPlayedAt || right.createdAt).localeCompare(left.lastPlayedAt || left.createdAt);
    if (recency) return recency;
    const building = Number(jobs.has(right.id)) - Number(jobs.has(left.id));
    return building || right.createdAt.localeCompare(left.createdAt) || left.title.localeCompare(right.title);
  });
}

function RetryLine({ onRetry }: { onRetry(): void }) {
  return (
    <p className="games-retry" role="alert">
      Couldn’t refresh the library.{' '}
      <GlassButton size="sm" onClick={onRetry}>
        Try again
      </GlassButton>
    </p>
  );
}
