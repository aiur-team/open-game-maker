import { useContext, useEffect, useRef, useState } from 'react';
import { UNSAFE_LocationContext, useNavigate, useParams } from 'react-router';
import { lazyScreen } from '../../app/lazy-screen';
import type { ScreenRoute } from '../../app/screen';
import { useSession } from '../../lib/api/session';
import { GamesBackdrop } from '../games/GamesBackdrop';
import { GamesScreen } from '../games/GamesScreen';
import { clearEditTransition, readEditTransition } from '../games/edit-transition';
import { versionsRoutes } from './versions/route';
import { GameAccountLoading } from './GameLoading';
import { GameScreen } from './lazy-game-screen';
/* After the game screen: this order is the order of their styles. */
import { useEditorAhead } from '../../features/editor/lazy-editor';

const AllowlistScreen = lazyScreen(() => import('./allowlist/AllowlistScreen'), 'AllowlistScreen');
const AssetScopeSheet = lazyScreen(() => import('./asset-scope/AssetScopeSheet'), 'AssetScopeSheet');
const GameResources = lazyScreen(() => import('./GameResources'), 'GameResources');

function GameEntry() {
  const { gameId } = useParams();
  return <GameEntryForLocation key={gameId} />;
}

function GameEntryForLocation() {
  const locationContext = useContext(UNSAFE_LocationContext)!;
  const navigate = useNavigate();
  const { data: session } = useSession();
  const location = locationContext.location;
  const origin = (
    location.state as { editOrigin?: { pathname?: unknown; search?: unknown; transition?: unknown } } | null
  )?.editOrigin;
  const snapshot = readEditTransition(origin?.transition, session?.user.id, session?.session?.id ?? null);
  const listSearch = typeof origin?.search === 'string' ? origin.search : undefined;
  const fromList =
    location.pathname.startsWith('/g/') &&
    new URLSearchParams(location.search).get('mode') === 'edit' &&
    origin?.pathname === '/all' &&
    listSearch !== undefined &&
    !!snapshot;
  // Alongside the game screen's own script, not after it.
  useEditorAhead(new URLSearchParams(location.search).get('mode') === 'edit');
  const [holding, setHolding] = useState(fromList);
  const activeHolding = holding && fromList;
  const lease = useRef(0);
  const settled = useRef(false);
  const currentTransition = useRef(origin?.transition);
  currentTransition.current = origin?.transition;
  useEffect(() => {
    const generation = ++lease.current;
    const transition = origin?.transition;
    return () =>
      queueMicrotask(() => {
        if (lease.current === generation || currentTransition.current !== transition) clearEditTransition(transition);
      });
  }, [origin?.transition]);
  return (
    <>
      <div
        inert={activeHolding}
        aria-hidden={activeHolding || undefined}
        style={activeHolding ? { position: 'fixed', inset: 0, opacity: 0, pointerEvents: 'none' } : undefined}
      >
        <GameScreen
          holdingList={activeHolding}
          onEntryReady={(result) => {
            /* GameScreen may report again before a back navigation lands; act once so it never goes back twice. */
            if (settled.current) return;
            settled.current = true;
            clearEditTransition(origin?.transition);
            if (result === 'denied') navigate(-1);
            else setHolding(false);
          }}
        />
      </div>
      {activeHolding && (
        <UNSAFE_LocationContext.Provider
          value={{
            ...locationContext,
            location: { ...location, pathname: '/all', search: listSearch ?? '', state: null },
          }}
        >
          <div className={snapshot?.chatBar ? 'has-executor-chat-bar' : undefined}>
            <GamesBackdrop paused />
            <GamesScreen
              editLoading
              editSnapshot={snapshot}
              onCancelEdit={() => {
                if (settled.current) return;
                settled.current = true;
                clearEditTransition(origin?.transition);
                navigate(-1);
              }}
            />
            <span
              role="status"
              style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clipPath: 'inset(50%)' }}
            >
              Loading editor
            </span>
          </div>
        </UNSAFE_LocationContext.Provider>
      )}
    </>
  );
}

export const route: ScreenRoute = {
  path: '/g/:gameId',
  element: <GameEntry />,
  loading: <GameAccountLoading />,
  load: GameScreen.load,
  chrome: 'app',
  auth: 'required',
  children: [
    ...versionsRoutes,
    { path: 'assets', element: <AllowlistScreen />, children: [{ path: 'scope', element: <AssetScopeSheet /> }] },
    { path: 'resources', element: <GameResources /> },
  ],
};
