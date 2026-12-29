import { useContext, useEffect, useRef, useState } from 'react';
import { UNSAFE_LocationContext, useNavigate, useParams } from 'react-router';
import type { ScreenRoute } from '../../app/screen';
import { useSession } from '../../lib/api/session';
import { GamesBackdrop } from '../games/GamesBackdrop';
import { GamesScreen } from '../games/GamesScreen';
import { clearEditTransition, readEditTransition } from '../games/edit-transition';
import { GameScreen } from './GameScreen';
import { mergeRoute } from './merge/route';
import { releasesRoute } from './releases/route';
import { versionsRoute } from './versions/route';
import { AllowlistScreen } from './allowlist/AllowlistScreen';
import { AssetScopeScreen } from './asset-scope/AssetScopeScreen';
import { GameAccountLoading } from './GameLoading';
import { GameResources } from './GameResources';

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
  chrome: 'app',
  auth: 'required',
  children: [
    versionsRoute,
    releasesRoute,
    mergeRoute,
    { path: 'assets', element: <AllowlistScreen /> },
    { path: 'assets/scope', element: <AssetScopeScreen /> },
    { path: 'resources', element: <GameResources /> },
  ],
};
